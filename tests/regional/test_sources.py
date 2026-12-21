"""Where M5 reads its masks from: expert contours or a model's predictions."""

from __future__ import annotations

import numpy as np
import pytest

from hearttwin.io.acdc import Patient
from hearttwin.io.nifti import write_volume
from hearttwin.regional.features import analyze_masks
from hearttwin.regional.sources import (
    SourceError,
    masks_for_source,
    parse_source,
    prediction_paths,
    source_dirname,
)


def _patient(pid: str = "patient001", size: int = 64, n_z: int = 4) -> Patient:
    shape = (n_z, size, size)
    mask = np.zeros(shape, dtype=np.uint8)
    yy, xx = np.ogrid[:size, :size]
    r = np.hypot(yy - size / 2.0, xx - size / 2.0)
    mask[:, (r > 10) & (r <= 16)] = 2
    mask[:, r <= 10] = 3
    mask[:, (r > 16) & (r <= 22) & (xx < size / 2)] = 1
    image = np.zeros(shape, dtype=np.float32)
    return Patient(
        pid=pid,
        split="train",
        group="NOR",
        height_cm=170.0,
        weight_kg=70.0,
        ed=0,
        es=11,
        n_frames=30,
        cine=None,
        img_ed=image,
        img_es=image.copy(),
        mask_ed=mask,
        mask_es=mask.copy(),
        spacing=(10.0, 1.5, 1.5),
        affine=np.diag([-1.0, -1.0, 1.0, 1.0]),
    )


def test_parse_source_and_folder_name():
    assert parse_source("expert") == ("expert", None)
    assert parse_source("oof:r1") == ("oof", "r1")
    assert parse_source("model:abc123") == ("model", "abc123")
    for bad in ("", "oof", "model:", "predicted:r1", "oof;r1"):
        with pytest.raises(SourceError, match="Unknown source"):
            parse_source(bad)
    # ':' is illegal in a Windows path and must never reach disk.
    assert source_dirname("model:abc123") == "model_abc123"
    assert source_dirname("expert") == "expert"


def test_expert_masks_come_from_the_cache():
    patient = _patient()
    ed, es = masks_for_source(patient, "expert")
    assert np.array_equal(ed, patient.mask_ed)
    assert np.array_equal(es, patient.mask_es)


def test_missing_prediction_says_how_to_make_it(tmp_path):
    patient = _patient()
    with pytest.raises(SourceError, match="hearttwin seg oof --run-group r1"):
        masks_for_source(patient, "oof:r1", pred_root=tmp_path)


def test_prediction_on_a_different_grid_is_refused(tmp_path):
    patient = _patient()
    ed_path, es_path = prediction_paths(patient, "r1", pred_root=tmp_path)
    ed_path.parent.mkdir(parents=True, exist_ok=True)
    wrong = np.zeros((4, 32, 32), dtype=np.uint8)
    for path in (ed_path, es_path):
        write_volume(path, wrong, patient.affine, dtype=np.uint8, spacing=patient.spacing)
    with pytest.raises(SourceError, match="not written on the scanner's grid"):
        masks_for_source(patient, "oof:r1", pred_root=tmp_path)


def test_model_masks_round_trip_and_feed_module_5(tmp_path):
    """The whole model path end to end: written prediction -> read back -> regional analysis."""
    patient = _patient()
    predicted = patient.mask_ed.copy()
    predicted[predicted == 3] = 3  # same shape, a different file
    ed_path, es_path = prediction_paths(patient, "oof_stub", pred_root=tmp_path)
    ed_path.parent.mkdir(parents=True, exist_ok=True)
    write_volume(ed_path, predicted, patient.affine, dtype=np.uint8, spacing=patient.spacing)
    # End systole: the same epicardium with a smaller cavity, i.e. a thicker wall.
    size = patient.mask_es.shape[-1]
    yy, xx = np.ogrid[:size, :size]
    r = np.hypot(yy - size / 2.0, xx - size / 2.0)
    es_mask = np.zeros_like(patient.mask_es)
    es_mask[:, (r > 6) & (r <= 16)] = 2
    es_mask[:, r <= 6] = 3
    es_mask[:, (r > 16) & (r <= 22) & (xx < size / 2)] = 1
    write_volume(es_path, es_mask, patient.affine, dtype=np.uint8, spacing=patient.spacing)

    mask_ed, mask_es = masks_for_source(patient, "oof:oof_stub", pred_root=tmp_path)
    assert mask_ed.shape == patient.mask_ed.shape
    assert np.array_equal(mask_ed, predicted)

    result = analyze_masks(
        mask_ed,
        mask_es,
        patient.spacing,
        pid=patient.pid,
        group=patient.group,
        source="oof:oof_stub",
        affine=patient.affine,
    )
    assert result.source == "oof:oof_stub"
    assert np.isfinite(result.features["wt_ed_mean"])
    assert result.to_dict()["source"] == "oof:oof_stub"
