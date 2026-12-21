"""M2-T1 S2-02 / S2-03: normalisation and in-plane resampling."""

from __future__ import annotations

import numpy as np
import pytest

import phantoms
from hearttwin.seg.preprocess import (
    crop_or_pad_2d,
    foreground_extent,
    normalise_volume,
    pad_to_multiple_2d,
    prepare_patient,
    resample_inplane,
)


def test_normalise_gives_zero_mean_unit_variance():
    rng = np.random.default_rng(0)
    volume = rng.normal(300, 80, size=(10, 64, 64)).astype(np.float32)
    out = normalise_volume(volume)
    assert out.mean() == pytest.approx(0.0, abs=0.02)
    assert out.std() == pytest.approx(1.0, abs=0.05)
    assert out.dtype == np.float32


def test_normalise_clips_a_bright_artefact():
    """A single very bright voxel must not flatten the rest of the volume."""
    rng = np.random.default_rng(0)
    volume = rng.normal(300, 80, size=(10, 64, 64)).astype(np.float32)
    with_spike = volume.copy()
    with_spike[0, 0, 0] = 1e6

    clean = normalise_volume(volume)
    spiked = normalise_volume(with_spike)
    # Away from the spike the two must agree closely; without clipping they would not.
    assert np.abs(clean[5] - spiked[5]).max() < 0.1


def test_normalise_a_constant_volume_is_zeros_not_nan():
    out = normalise_volume(np.full((4, 8, 8), 7.0, dtype=np.float32))
    assert np.all(out == 0.0)
    assert np.isfinite(out).all()


def test_resample_disc_keeps_its_physical_area():
    """AC-1 (d): a disc of known area keeps that area within 3% after resampling."""
    radius_mm = 30.0
    spacing = (10.0, 1.367, 1.367)
    disc = phantoms.concentric_ring(0.0, radius_mm, shape=(1, 256, 256), spacing=spacing)
    image = disc.astype(np.float32)

    area_before = float(disc.sum()) * spacing[1] * spacing[2]
    _, mask_after, new_spacing = resample_inplane(image, disc, spacing, target=1.5)
    area_after = float(mask_after.sum()) * new_spacing[1] * new_spacing[2]

    assert new_spacing == (10.0, 1.5, 1.5)
    assert area_after == pytest.approx(area_before, rel=0.03)
    assert area_before == pytest.approx(np.pi * radius_mm**2, rel=0.03)


def test_resample_leaves_the_slice_axis_alone():
    image = np.zeros((7, 64, 64), dtype=np.float32)
    out, _, spacing = resample_inplane(image, None, (10.0, 1.0, 1.0), target=1.5)
    assert out.shape[0] == 7
    assert spacing[0] == 10.0


def test_resample_scales_the_in_plane_shape():
    image = np.zeros((3, 300, 150), dtype=np.float32)
    out, _, _ = resample_inplane(image, None, (10.0, 3.0, 0.75), target=1.5)
    assert out.shape == (3, 600, 75)


def test_resample_keeps_labels_integral():
    """The mask must use nearest neighbour: no half-labels at the boundary."""
    mask = phantoms.labelled_heart(shape=(6, 128, 128))
    image = mask.astype(np.float32)
    _, out_mask, _ = resample_inplane(image, mask, (10.0, 1.367, 1.367), target=1.5)
    assert set(np.unique(out_mask).tolist()) <= {0, 1, 2, 3}
    assert out_mask.dtype == np.uint8


def test_resample_is_a_no_op_at_the_target_spacing():
    image = np.arange(2 * 8 * 8, dtype=np.float32).reshape(2, 8, 8)
    out, _, spacing = resample_inplane(image, None, (10.0, 1.5, 1.5), target=1.5)
    assert np.array_equal(out, image)
    assert spacing == (10.0, 1.5, 1.5)


@pytest.mark.parametrize("spacing", [(0.0, 1.5, 1.5), (10.0, -1.0, 1.5)])
def test_resample_rejects_a_bad_spacing(spacing):
    with pytest.raises(ValueError, match="spacing"):
        resample_inplane(np.zeros((2, 4, 4), dtype=np.float32), None, spacing)


def test_crop_or_pad_centres_and_offsets():
    arr = np.arange(100, dtype=np.float32).reshape(10, 10)
    assert crop_or_pad_2d(arr, 4).shape == (4, 4)
    assert crop_or_pad_2d(arr, 20).shape == (20, 20)
    centred = crop_or_pad_2d(arr, 2)
    shifted = crop_or_pad_2d(arr, 2, offset=(1, 0))
    assert not np.array_equal(centred, shifted)


def test_crop_pads_with_the_given_value():
    arr = np.ones((4, 4), dtype=np.float32)
    out = crop_or_pad_2d(arr, 8)
    assert out[0, 0] == 0.0
    assert out.sum() == 16.0


def test_pad_to_multiple_of_32():
    arr = np.ones((233, 197), dtype=np.float32)
    out, pads = pad_to_multiple_2d(arr, 32)
    assert out.shape == (256, 224)
    assert out.sum() == arr.sum()
    assert pads == ((11, 12), (13, 14))


def test_pad_to_multiple_is_a_no_op_when_already_aligned():
    arr = np.ones((64, 32), dtype=np.float32)
    out, pads = pad_to_multiple_2d(arr, 32)
    assert out.shape == (64, 32)
    assert pads == ((0, 0), (0, 0))


def test_foreground_extent():
    mask = np.zeros((3, 64, 64), dtype=np.uint8)
    mask[1, 10:30, 20:25] = 3
    assert foreground_extent(mask) == (20, 5)
    assert foreground_extent(np.zeros((3, 8, 8), dtype=np.uint8)) == (0, 0)


class StubPatient:
    def __init__(self):
        self.pid = "patient001"
        self.group = "DCM"
        self.spacing = (10.0, 1.367, 1.367)
        self.img_ed = np.random.default_rng(0).normal(300, 50, size=(10, 256, 216)).astype(np.float32)
        self.img_es = self.img_ed.copy()
        self.mask_ed = phantoms.labelled_heart(shape=(10, 256, 216), spacing=self.spacing)
        self.mask_es = self.mask_ed.copy()


def test_prepare_patient_resamples_normalises_and_keeps_the_original_grid():
    prepared = prepare_patient(StubPatient(), target_spacing=1.5)

    assert prepared.spacing == (10.0, 1.5, 1.5)
    assert prepared.original_spacing == (10.0, 1.367, 1.367)
    assert prepared.original_shape == (10, 256, 216)
    assert prepared.image_ed.shape[0] == 10
    assert prepared.image_ed.shape[1:] != (256, 216)  # resampled in plane
    assert prepared.image_ed.mean() == pytest.approx(0.0, abs=0.05)
    assert set(np.unique(prepared.mask_ed).tolist()) <= {0, 1, 2, 3}
    assert prepared.group == "DCM"


def test_prepared_patient_round_trips_through_the_cache(tmp_path):
    from hearttwin.seg.preprocess import read_prepared, write_prepared

    prepared = prepare_patient(StubPatient(), target_spacing=1.5)
    write_prepared(prepared, tmp_path)
    back = read_prepared("patient001", tmp_path)

    assert np.array_equal(back.image_ed, prepared.image_ed)
    assert np.array_equal(back.mask_es, prepared.mask_es)
    assert back.spacing == prepared.spacing
    assert back.original_shape == prepared.original_shape
    assert back.group == "DCM"


def test_the_cache_folder_name_carries_the_spacing(tmp_path):
    from hearttwin.seg.preprocess import cache_dir

    assert cache_dir(1.5, tmp_path).name == "seg_1p50mm"
    assert cache_dir(1.25, tmp_path).name == "seg_1p25mm"
    assert cache_dir(1.5, tmp_path) != cache_dir(1.25, tmp_path)
