"""Phantom tests for M3 cine motion and volume curves."""

from __future__ import annotations

import numpy as np
import pytest

from hearttwin.metrics.volumes import LABELS
from hearttwin.temporal.cine import _select_frame_indices, volume_curves


def _make_pulsating_lv_sequence(radii: list[float], shape: tuple[int, int, int] = (20, 40, 40)) -> np.ndarray:
    """Create a 4D mask sequence with a spherical LV pulsating across frames."""
    z, y, x = np.ogrid[: shape[0], : shape[1], : shape[2]]
    cz, cy, cx = shape[0] / 2.0, shape[1] / 2.0, shape[2] / 2.0
    dist = np.sqrt((z - cz) ** 2 + (y - cy) ** 2 + (x - cx) ** 2)
    frames = []
    for r in radii:
        m = np.zeros(shape, dtype=np.uint8)
        m[dist <= r] = LABELS["LV"]
        m[(dist > r) & (dist <= r + 2.0)] = LABELS["MYO"]
        frames.append(m)
    return np.stack(frames, axis=0)


def test_select_frame_indices_preserves_required_frames():
    idxs = _select_frame_indices(15, frame_stride=4, required=(7, 14))
    assert idxs == [0, 4, 7, 8, 12, 14]


def test_volume_curves_detects_ed_es_and_rates():
    # Largest at frame 0 (ED), smallest at frame 3 (ES), refilling by frame 5
    radii = [9.0, 7.5, 6.0, 5.0, 6.5, 8.2]
    masks = _make_pulsating_lv_sequence(radii)
    spacing = (2.0, 1.5, 1.5)

    res = volume_curves(masks, spacing, info_ed=0, info_es=3)
    assert res["detected_ed_idx"] == 0
    assert res["detected_es_idx"] == 3
    assert res["detected_ed_frame"] == 0
    assert res["detected_es_frame"] == 3
    assert res["lv_edv_ml"] > res["lv_esv_ml"]
    expected_ef = (res["lv_edv_ml"] - res["lv_esv_ml"]) / res["lv_edv_ml"] * 100.0
    assert res["lv_ef_pct"] == pytest.approx(expected_ef, rel=1e-6)
    assert res["peak_ejection_rate_edv_per_cycle"] > 0.0
    assert res["peak_filling_rate_edv_per_cycle"] > 0.0
    assert res["rate_unit"] == "EDV/cycle"
    assert len(res["v_lv_ml"]) == len(radii)
    assert len(res["v_myo_ml"]) == len(radii)
    assert len(res["v_rv_ml"]) == len(radii)


def test_volume_curves_rejects_bad_shape():
    with pytest.raises(ValueError, match="masks_4d must have shape"):
        volume_curves(np.zeros((10, 10, 10), dtype=np.uint8), (1.0, 1.0, 1.0))
