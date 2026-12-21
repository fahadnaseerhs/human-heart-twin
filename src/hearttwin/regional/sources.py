"""Where Module 5's masks come from: expert contours or a model's predictions.

One run never mixes sources. ``expert`` reads the ACDC contours out of the
prepared cache; ``oof:<run_group>`` and ``model:<run_group>`` read the NIfTI
masks that ``hearttwin seg oof`` / ``hearttwin seg infer`` wrote, on the
scanner's own grid, and take spacing, affine and pathology group from the cache
for the same patient. That is deliberate: the *only* difference between the
expert table and the model table is the outline itself, so comparing the two
measures the segmentation, not a change of geometry or metadata.
"""

from __future__ import annotations

from pathlib import Path

import numpy as np

from hearttwin.io.acdc import Patient
from hearttwin.io.nifti import read_volume

PRED_ROOT = Path(__file__).resolve().parents[3] / "outputs" / "pred"
EXPERT = "expert"
MODEL_KINDS: frozenset[str] = frozenset({"oof", "model"})


class SourceError(ValueError):
    """Raised for an unusable --source, or masks that do not match the patient."""


def parse_source(source: str) -> tuple[str, str | None]:
    """``"expert"`` -> ``("expert", None)``; ``"oof:r1"`` -> ``("oof", "r1")``."""
    text = str(source).strip()
    if text == EXPERT:
        return EXPERT, None
    kind, _, run_group = text.partition(":")
    if kind not in MODEL_KINDS or not run_group:
        raise SourceError(
            f"Unknown source {source!r}. Use 'expert', 'oof:<run_group>' or 'model:<run_id>' "
            "(the folder name under outputs/pred/)."
        )
    return kind, run_group


def source_dirname(source: str) -> str:
    """A filesystem-safe folder name for a source (``model:r1`` -> ``model_r1``).

    Windows forbids ``:`` in a path, so the colon never reaches disk.
    """
    return str(source).replace(":", "_")


def prediction_paths(patient: Patient, run_group: str, *, pred_root: str | Path | None = None) -> tuple[Path, Path]:
    """The ED and ES prediction files for one patient, named as the writers name them."""
    directory = Path(pred_root or PRED_ROOT) / run_group
    return (
        directory / f"{patient.pid}_frame{patient.ed + 1:02d}_pred.nii.gz",
        directory / f"{patient.pid}_frame{patient.es + 1:02d}_pred.nii.gz",
    )


def masks_for_source(
    patient: Patient,
    source: str,
    *,
    pred_root: str | Path | None = None,
) -> tuple[np.ndarray, np.ndarray]:
    """Return ``(mask_ed, mask_es)`` for one patient from the requested source."""
    kind, run_group = parse_source(source)
    if kind == EXPERT:
        if patient.mask_ed is None or patient.mask_es is None:
            raise SourceError(f"{patient.pid}: expert masks are missing from the cache")
        return np.asarray(patient.mask_ed), np.asarray(patient.mask_es)

    assert run_group is not None
    ed_path, es_path = prediction_paths(patient, run_group, pred_root=pred_root)
    for path in (ed_path, es_path):
        if not path.is_file():
            raise SourceError(
                f"{patient.pid}: no prediction at {path}. Produce it with "
                f"`hearttwin seg oof --run-group {run_group}` before running M5 on it."
            )

    mask_ed = np.asarray(read_volume(ed_path, dtype=np.uint8).data, dtype=np.uint8)
    mask_es = np.asarray(read_volume(es_path, dtype=np.uint8).data, dtype=np.uint8)

    # A prediction on a different grid than the scan it came from is a bug upstream,
    # not something to resample away here.
    if patient.mask_ed is not None and mask_ed.shape != patient.mask_ed.shape:
        raise SourceError(
            f"{patient.pid}: predicted ED mask is {mask_ed.shape}, the scan is "
            f"{patient.mask_ed.shape}. The prediction was not written on the scanner's grid."
        )
    if patient.mask_es is not None and mask_es.shape != patient.mask_es.shape:
        raise SourceError(
            f"{patient.pid}: predicted ES mask is {mask_es.shape}, the scan is "
            f"{patient.mask_es.shape}."
        )
    return mask_ed, mask_es
