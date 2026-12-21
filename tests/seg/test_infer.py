"""M2-T2 S2-14: inference puts a prediction back on the scanner's own grid."""

from __future__ import annotations

import numpy as np
import pytest
import torch

from hearttwin.io.nifti import read_volume, write_volume
from hearttwin.seg.infer import predict_patient, predict_probabilities, probabilities_to_native
from hearttwin.seg.preprocess import PreparedPatient


class StripeModel(torch.nn.Module):
    """A fixed, untrained stand-in: predicts LV wherever the image is positive.

    Using a real U-Net here would make the test slow and would test torch, not
    the inference plumbing.
    """

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        b, _, h, w = x.shape
        logits = torch.zeros(b, 4, h, w)
        logits[:, 0] = 1.0
        logits[:, 3] = (x[:, 0] > 0).float() * 10.0
        return logits


def test_predict_probabilities_shape_and_normalisation():
    model = StripeModel()
    volume = np.zeros((5, 100, 70), dtype=np.float32)
    volume[:, 20:60, 10:40] = 1.0

    probs = predict_probabilities(model, volume, "cpu")
    assert probs.shape == (5, 4, 100, 70)  # cropped back from the padded size
    assert probs.sum(axis=1) == pytest.approx(np.ones((5, 100, 70)), abs=1e-5)


def test_predict_handles_a_shape_that_is_not_a_multiple_of_32():
    model = StripeModel()
    volume = np.zeros((2, 233, 197), dtype=np.float32)
    assert predict_probabilities(model, volume, "cpu").shape == (2, 4, 233, 197)


def test_prediction_lands_where_the_signal_is():
    model = StripeModel()
    volume = np.zeros((3, 64, 64), dtype=np.float32)
    volume[:, 10:30, 10:30] = 1.0

    mask = np.argmax(predict_probabilities(model, volume, "cpu"), axis=1)
    assert mask[0, 20, 20] == 3
    assert mask[0, 50, 50] == 0


def test_probabilities_resample_back_to_the_native_grid():
    probs = np.zeros((4, 4, 200, 160), dtype=np.float32)
    probs[:, 3] = 1.0

    native = probabilities_to_native(probs, (10.0, 1.5, 1.5), (10.0, 1.367, 1.367), (4, 220, 176))
    assert native.shape == (4, 4, 220, 176)
    assert np.argmax(native, axis=1)[0, 100, 80] == 3


def test_probabilities_to_native_is_a_no_op_at_equal_spacing():
    probs = np.zeros((2, 4, 32, 32), dtype=np.float32)
    probs[:, 2] = 1.0
    native = probabilities_to_native(probs, (10.0, 1.5, 1.5), (10.0, 1.5, 1.5), (2, 32, 32))
    assert np.array_equal(np.argmax(native, axis=1), np.full((2, 32, 32), 2))


def test_area_outside_the_resampled_extent_is_background():
    probs = np.zeros((1, 4, 10, 10), dtype=np.float32)
    probs[:, 3] = 1.0
    native = probabilities_to_native(probs, (10.0, 1.5, 1.5), (10.0, 1.5, 1.5), (1, 40, 40))
    assert np.argmax(native, axis=1)[0, 35, 35] == 0


def make_prepared() -> PreparedPatient:
    image = np.zeros((3, 64, 50), dtype=np.float32)
    image[:, 20:40, 15:35] = 1.0
    mask = np.zeros((3, 64, 50), dtype=np.uint8)
    mask[:, 20:40, 15:35] = 3
    return PreparedPatient(
        pid="patient001",
        image_ed=image,
        image_es=image.copy(),
        mask_ed=mask,
        mask_es=mask.copy(),
        spacing=(10.0, 1.5, 1.5),
        original_spacing=(10.0, 1.367, 1.367),
        original_shape=(3, 70, 55),
        group="NOR",
    )


def test_predict_patient_returns_both_phases_on_the_native_grid():
    result = predict_patient(StripeModel(), make_prepared(), "cpu", native=True)
    assert set(result) == {"prob_ED", "prob_ES", "mask_ED", "mask_ES"}
    assert result["mask_ED"].shape == (3, 70, 55)
    assert result["mask_ED"].dtype == np.uint8
    assert set(np.unique(result["mask_ED"]).tolist()) <= {0, 1, 2, 3}


def test_predict_patient_can_stay_at_the_prepared_spacing():
    result = predict_patient(StripeModel(), make_prepared(), "cpu", native=False)
    assert result["mask_ED"].shape == (3, 64, 50)


def test_nifti_round_trip_preserves_the_affine_and_the_axis_order(tmp_path):
    """A prediction written with the source affine must come back unchanged,
    or a viewer will overlay it on the wrong anatomy."""
    mask = np.zeros((3, 8, 6), dtype=np.uint8)
    mask[1, 2:5, 1:4] = 2
    affine = np.array([[1.5, 0, 0, -10.0], [0, 1.5, 0, -20.0], [0, 0, 10.0, 5.0], [0, 0, 0, 1.0]])

    path = write_volume(tmp_path / "pred.nii.gz", mask, affine)
    back = read_volume(path, dtype=np.uint8)

    assert back.data.shape == mask.shape
    assert np.array_equal(back.data, mask)
    assert np.allclose(back.affine, affine)
    assert back.spacing == pytest.approx((10.0, 1.5, 1.5))


def test_write_volume_rejects_a_4d_array(tmp_path):
    with pytest.raises(ValueError, match="3D"):
        write_volume(tmp_path / "x.nii.gz", np.zeros((2, 3, 4, 5)), np.eye(4))


def test_spacing_survives_an_affine_that_carries_no_scale(tmp_path):
    """The ACDC case, and a regression test for a bug that was real.

    ACDC's affine is a unit matrix with axis flips: it encodes no voxel size,
    and the true spacing lives only in the header's pixdim. If `write_volume`
    lets nibabel derive pixdim from that affine it writes 1 mm isotropic, and
    every volume computed from the file afterwards is about 24x too small.
    """
    acdc_affine = np.diag([-1.0, -1.0, 1.0, 1.0])
    mask = np.zeros((10, 32, 24), dtype=np.uint8)
    mask[4:7, 10:20, 8:16] = 3
    spacing = (10.0, 1.5625, 1.5625)

    path = write_volume(tmp_path / "pred.nii.gz", mask, acdc_affine, spacing=spacing)
    back = read_volume(path, dtype=np.uint8)

    assert back.spacing == pytest.approx(spacing)
    assert np.array_equal(back.data, mask)
    assert np.allclose(back.affine, acdc_affine)

    # And the volume computed from the written file matches the one computed in memory.
    from hearttwin.metrics.volumes import label_volume_ml

    assert label_volume_ml(back.data, back.spacing, 3) == pytest.approx(
        label_volume_ml(mask, spacing, 3)
    )


def test_omitting_spacing_falls_back_to_the_affine_scale(tmp_path):
    affine = np.diag([1.5, 1.5, 10.0, 1.0])
    mask = np.zeros((4, 8, 8), dtype=np.uint8)
    path = write_volume(tmp_path / "p.nii.gz", mask, affine)
    assert read_volume(path, dtype=np.uint8).spacing == pytest.approx((10.0, 1.5, 1.5))


def test_write_volume_rejects_a_degenerate_spacing(tmp_path):
    with pytest.raises(ValueError, match="spacing"):
        write_volume(tmp_path / "p.nii.gz", np.zeros((2, 4, 4), dtype=np.uint8), np.eye(4), spacing=(0.0, 1.5, 1.5))
