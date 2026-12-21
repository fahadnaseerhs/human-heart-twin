"""Synthetic phantom tests for Module 5 wall thickness and thickening (S5-08, AC-1)."""

from __future__ import annotations

import numpy as np
import pytest

from hearttwin.regional.aha import (
    aggregate_segments,
    rv_insertion_angles_volume,
    segment_map,
    segment_thickening,
)
from hearttwin.regional.thickness import (
    OpenRingError,
    wall_thickness_slice,
    wall_thickness_volume,
)


def _make_annulus_slice(
    shape: tuple[int, int],
    spacing_xy: tuple[float, float],
    r_in_mm: float,
    r_out_mm: float,
    *,
    center: tuple[float, float] | None = None,
) -> tuple[np.ndarray, np.ndarray]:
    """Create a 2D concentric (myo, lv) ring in physical millimetres."""
    h, w = shape
    dy, dx = spacing_xy
    cy, cx = center if center is not None else ((h - 1) / 2.0, (w - 1) / 2.0)
    yy, xx = np.ogrid[:h, :w]
    dist_mm = np.hypot((yy - cy) * dy, (xx - cx) * dx)
    lv = dist_mm <= r_in_mm
    myo = (dist_mm > r_in_mm) & (dist_mm <= r_out_mm)
    return myo, lv


def _add_left_rv(myo: np.ndarray, lv: np.ndarray, r_out_px: float) -> np.ndarray:
    """Attach a synthetic crescent RV on the left side (septal side, col < center_col)."""
    h, w = myo.shape
    cy, cx = (h - 1) / 2.0, (w - 1) / 2.0
    yy, xx = np.ogrid[:h, :w]
    dist_px = np.hypot(yy - cy, xx - cx)
    # RV hugs the left side of MYO (angles around pi, within +-45 deg)
    ang = np.arctan2(yy - cy, xx - cx)
    in_septal_arc = np.abs(np.abs(ang) - np.pi) <= np.deg2rad(45.0)
    rv = in_septal_arc & (dist_px > r_out_px - 0.5) & (dist_px <= r_out_px + 8.0) & (~myo) & (~lv)
    return rv


def test_annulus_thickness():
    spacing_xy = (1.5, 1.5)
    myo, lv = _make_annulus_slice((128, 128), spacing_xy, r_in_mm=20.0, r_out_mm=30.0)
    sl = wall_thickness_slice(myo, lv, spacing_xy)

    assert sl.thickness_mm.size > 50
    max_err = float(np.max(np.abs(sl.thickness_mm - 10.0)))
    mean_err = float(abs(np.mean(sl.thickness_mm) - 10.0))
    assert max_err <= spacing_xy[0] + 1e-6
    assert mean_err < 0.75


def test_one_sided_thickening():
    spacing = (8.0, 1.5, 1.5)
    n_z, h, w = 9, 128, 128
    cy, cx = (h - 1) / 2.0, (w - 1) / 2.0
    yy, xx = np.ogrid[:h, :w]
    dist_mm = np.hypot((yy - cy) * 1.5, (xx - cx) * 1.5)
    ang = np.arctan2(yy - cy, xx - cx)

    # Thickened 90-degree arc on the right (lateral wall: |angle| <= 45 deg, segments 5,6 / 11,12 / 16)
    r_in = 20.0
    r_out_base = 30.0
    r_out_thick = 34.0

    myo_ed = np.zeros((n_z, h, w), dtype=bool)
    lv_ed = np.zeros((n_z, h, w), dtype=bool)
    rv_ed = np.zeros((n_z, h, w), dtype=bool)

    myo_es = np.zeros((n_z, h, w), dtype=bool)
    lv_es = np.zeros((n_z, h, w), dtype=bool)
    rv_es = np.zeros((n_z, h, w), dtype=bool)

    lat_arc = np.abs(ang) <= np.deg2rad(45.0)
    r_out_es = np.where(lat_arc, r_out_thick, r_out_base)

    for z in range(n_z):
        lv_ed[z] = dist_mm <= r_in
        myo_ed[z] = (dist_mm > r_in) & (dist_mm <= r_out_base)
        rv_ed[z] = _add_left_rv(myo_ed[z], lv_ed[z], r_out_base / 1.5)

        lv_es[z] = dist_mm <= r_in
        myo_es[z] = (dist_mm > r_in) & (dist_mm <= r_out_es)
        rv_es[z] = _add_left_rv(myo_es[z], lv_es[z], r_out_base / 1.5)

    tv_ed = wall_thickness_volume(myo_ed, lv_ed, spacing)
    tv_es = wall_thickness_volume(myo_es, lv_es, spacing)
    rv_ang_ed = rv_insertion_angles_volume(tv_ed, myo_ed, lv_ed, rv_ed)
    rv_ang_es = rv_insertion_angles_volume(tv_es, myo_es, lv_es, rv_es)

    smap_ed = segment_map(tv_ed, rv_ang_ed)
    smap_es = segment_map(tv_es, rv_ang_es)
    seg_ed = aggregate_segments(smap_ed)
    seg_es = aggregate_segments(smap_es)
    th = segment_thickening(seg_ed, seg_es)

    # Lateral segments (5, 6, 11, 12, 16) capture the 3 o'clock arc; septal/anterior/inferior stay ~0%.
    assert max(th[5], th[6], th[11], th[12], th[16]) > 25.0
    for unthickened in (1, 2, 3, 4, 7, 8, 9, 10, 13, 14, 15):
        assert abs(seg_es[unthickened].mean_mm - seg_ed[unthickened].mean_mm) <= 1.5
        assert abs(th[unthickened]) < 5.0


# Measured, not assumed: the ED/ES annulus phantom run through the full volume ->
# segment -> thickening pipeline on a fixed 192 x 192 grid, at the in-plane
# spacings that actually occur in the ACDC training cohort (0.70-1.92 mm).
# Nearest-distance thickness underestimates a known annulus by a near-constant
# 0.25-0.50 mm, so the ED/ES *ratio* picks up a quantisation error that is NOT
# one-directional: +5.2 points at 1.5625 mm, -1.0 at 1.875 mm. AC-1's "50 +- 2%"
# holds only at 1.0 mm, finer than any patient in the cohort.
THICKENING_PHANTOM_PCT: dict[float, float] = {
    1.0: 50.66,
    1.2153: 52.07,
    1.37: 53.30,
    1.5625: 55.15,
    1.68: 49.65,
    1.875: 48.99,
}
ANNULUS_BIAS_MM_RANGE = (-0.60, -0.15)


def _ring_volume_with_rv(
    spacing_xy: tuple[float, float],
    r_in_mm: float,
    r_out_mm: float,
    *,
    n_z: int = 9,
    shape: tuple[int, int] = (192, 192),
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Annulus stack in physical mm with a septal RV crescent, at any spacing."""
    h, w = shape
    dy, dx = spacing_xy
    myo_2d, lv_2d = _make_annulus_slice(shape, spacing_xy, r_in_mm=r_in_mm, r_out_mm=r_out_mm)
    cy, cx = (h - 1) / 2.0, (w - 1) / 2.0
    yy, xx = np.ogrid[:h, :w]
    dist_mm = np.hypot((yy - cy) * dy, (xx - cx) * dx)
    ang = np.arctan2(yy - cy, xx - cx)
    arc = np.abs(np.abs(ang) - np.pi) <= np.deg2rad(45.0)
    rv_2d = arc & (dist_mm > r_out_mm - 0.5 * dy) & (dist_mm <= r_out_mm + 8.0) & (~myo_2d) & (~lv_2d)
    grow = lambda a: np.broadcast_to(a, (n_z, h, w)).copy()  # noqa: E731
    return grow(myo_2d), grow(lv_2d), grow(rv_2d)


def _phantom_thickening(spacing_mm: float) -> np.ndarray:
    """Per-segment thickening (%) for the ED 10 mm -> ES 15 mm phantom at one spacing."""
    sp_xy = (spacing_mm, spacing_mm)
    spacing = (8.0, spacing_mm, spacing_mm)
    myo_ed, lv_ed, rv_ed = _ring_volume_with_rv(sp_xy, 20.0, 30.0)
    myo_es, lv_es, rv_es = _ring_volume_with_rv(sp_xy, 15.0, 30.0)

    tv_ed = wall_thickness_volume(myo_ed, lv_ed, spacing)
    tv_es = wall_thickness_volume(myo_es, lv_es, spacing)
    seg_ed = aggregate_segments(segment_map(tv_ed, rv_insertion_angles_volume(tv_ed, myo_ed, lv_ed, rv_ed)))
    seg_es = aggregate_segments(segment_map(tv_es, rv_insertion_angles_volume(tv_es, myo_es, lv_es, rv_es)))
    th = segment_thickening(seg_ed, seg_es)
    return np.array([th[seg] for seg in range(1, 17)], dtype=np.float64)


@pytest.mark.parametrize("spacing_mm", sorted(THICKENING_PHANTOM_PCT))
def test_thickening_bias_across_spacings(spacing_mm: float):
    """The 50 +- 2% claim is resolution-dependent: record the error, never hide it."""
    th = _phantom_thickening(spacing_mm)
    assert np.isfinite(th).all()
    expected = THICKENING_PHANTOM_PCT[spacing_mm]
    assert abs(float(th.mean()) - expected) < 1.5, (
        f"thickening at {spacing_mm} mm moved from the recorded {expected:.2f}% to {th.mean():.2f}%"
    )
    # Only the 1.0 mm case meets AC-1's +-2 point window; the rest are documented.
    if spacing_mm <= 1.0:
        assert 48.0 <= float(th.mean()) <= 52.0


@pytest.mark.parametrize("spacing_mm", sorted(THICKENING_PHANTOM_PCT))
def test_annulus_bias_is_a_subpixel_underestimate(spacing_mm: float):
    """A known 10 mm annulus reads 9.5-9.8 mm at every cohort spacing: sign asserted."""
    sp_xy = (spacing_mm, spacing_mm)
    myo, lv = _make_annulus_slice((192, 192), sp_xy, r_in_mm=20.0, r_out_mm=30.0)
    bias = float(wall_thickness_slice(myo, lv, sp_xy).thickness_mm.mean()) - 10.0
    lo, hi = ANNULUS_BIAS_MM_RANGE
    assert lo < bias < hi, f"annulus bias {bias:+.2f} mm at {spacing_mm} mm spacing left [{lo}, {hi}]"
    assert abs(bias) < max(sp_xy), "bias must stay inside one pixel spacing (AC-1)"


def test_sparse_segment_reported_as_nan():
    """A segment with fewer than min_points endocardial points is nan, never a small number."""
    spacing_xy = (1.5, 1.5)
    myo, lv, rv = _ring_volume_with_rv(spacing_xy, 20.0, 30.0, n_z=3, shape=(128, 128))
    tv = wall_thickness_volume(myo, lv, (8.0, *spacing_xy))
    smap = segment_map(tv, rv_insertion_angles_volume(tv, myo, lv, rv))

    # Starve segment 2 (basal anteroseptal) down to 3 points across its slices.
    for segs in smap.slice_segments.values():
        hit = np.flatnonzero(segs == 2)
        if hit.size > 1:
            segs[hit[1:]] = 3
    kept = sum(int((smap.slice_segments[sl.slice_idx] == 2).sum()) for sl in tv.slices)
    assert 0 < kept < 10

    stats = aggregate_segments(smap, min_points=10)
    assert np.isnan(stats[2].mean_mm)
    assert np.isnan(stats[2].std_mm)
    assert stats[2].n_points == kept
    assert np.isfinite(stats[4].mean_mm)


def test_ed_es_pair():
    spacing = (8.0, 1.0, 1.0)
    n_z, h, w = 9, 128, 128
    myo_ed_2d, lv_ed_2d = _make_annulus_slice((h, w), (1.0, 1.0), r_in_mm=20.0, r_out_mm=30.0)
    rv_ed_2d = _add_left_rv(myo_ed_2d, lv_ed_2d, r_out_px=30.0)

    myo_es_2d, lv_es_2d = _make_annulus_slice((h, w), (1.0, 1.0), r_in_mm=15.0, r_out_mm=30.0)
    rv_es_2d = _add_left_rv(myo_es_2d, lv_es_2d, r_out_px=30.0)

    myo_ed = np.broadcast_to(myo_ed_2d, (n_z, h, w)).copy()
    lv_ed = np.broadcast_to(lv_ed_2d, (n_z, h, w)).copy()
    rv_ed = np.broadcast_to(rv_ed_2d, (n_z, h, w)).copy()

    myo_es = np.broadcast_to(myo_es_2d, (n_z, h, w)).copy()
    lv_es = np.broadcast_to(lv_es_2d, (n_z, h, w)).copy()
    rv_es = np.broadcast_to(rv_es_2d, (n_z, h, w)).copy()

    tv_ed = wall_thickness_volume(myo_ed, lv_ed, spacing)
    tv_es = wall_thickness_volume(myo_es, lv_es, spacing)
    smap_ed = segment_map(tv_ed, rv_insertion_angles_volume(tv_ed, myo_ed, lv_ed, rv_ed))
    smap_es = segment_map(tv_es, rv_insertion_angles_volume(tv_es, myo_es, lv_es, rv_es))

    seg_ed = aggregate_segments(smap_ed)
    seg_es = aggregate_segments(smap_es)
    th = segment_thickening(seg_ed, seg_es)

    # AC-1 as written: 50 +- 2% at 1.0 mm. For coarser, real spacings see
    # test_thickening_bias_across_spacings.
    for seg in range(1, 17):
        assert 48.0 <= th[seg] <= 52.0, f"segment {seg} thickening {th[seg]:.2f}% outside 50+-2%"


def test_ellipse_bias():
    """On an elliptical annulus with aspect 1.5, nearest-distance underestimates uniform radial offset."""
    spacing_xy = (1.0, 1.0)
    h, w = 160, 160
    cy, cx = (h - 1) / 2.0, (w - 1) / 2.0
    yy, xx = np.ogrid[:h, :w]
    dy = (yy - cy) * spacing_xy[0]
    dx = (xx - cx) * spacing_xy[1]

    a_in, b_in = 30.0, 20.0  # aspect 1.5
    nominal_t = 10.0
    a_out, b_out = a_in + nominal_t, b_in + nominal_t

    lv = ((dx / a_in) ** 2 + (dy / b_in) ** 2) <= 1.0
    epi = ((dx / a_out) ** 2 + (dy / b_out) ** 2) <= 1.0
    myo = epi & (~lv)

    sl = wall_thickness_slice(myo, lv, spacing_xy)
    mean_t = float(np.mean(sl.thickness_mm))
    # Oblique chords between co-axial ellipses are shorter than nominal_t = 10.0 mm.
    assert mean_t < nominal_t
    assert 8.0 < mean_t < 10.0


def test_open_ring_excluded():
    spacing_xy = (1.5, 1.5)
    myo, lv = _make_annulus_slice((128, 128), spacing_xy, r_in_mm=20.0, r_out_mm=30.0)
    yy, xx = np.ogrid[:128, :128]
    ang = np.arctan2(yy - 63.5, xx - 63.5)
    # Cut a 40-degree gap in the myocardial ring
    myo_open = myo & (np.abs(ang) > np.deg2rad(20.0))

    with pytest.raises(OpenRingError) as exc:
        wall_thickness_slice(myo_open, lv, spacing_xy)
    assert exc.value.reason == "open_base"

    # Volume mode records exclusions without failing
    myo_vol = np.stack([myo_open, myo, np.zeros_like(myo), myo], axis=0)
    lv_vol = np.stack([lv, lv, np.zeros_like(lv), np.zeros_like(lv)], axis=0)
    tv = wall_thickness_volume(myo_vol, lv_vol, (8.0, 1.5, 1.5))
    assert [s.slice_idx for s in tv.slices] == [1]
    assert [(e.slice_idx, e.reason) for e in tv.excluded] == [
        (0, "open_base"),
        (2, "no_cavity"),
        (3, "apical_dot"),
    ]


def test_spacing_respected():
    myo_1, lv_1 = _make_annulus_slice((128, 128), (1.0, 1.0), r_in_mm=20.0, r_out_mm=30.0)
    myo_2, lv_2 = _make_annulus_slice((128, 128), (2.0, 2.0), r_in_mm=20.0, r_out_mm=30.0)

    sl_1 = wall_thickness_slice(myo_1, lv_1, (1.0, 1.0))
    sl_2 = wall_thickness_slice(myo_2, lv_2, (2.0, 2.0))

    assert abs(float(sl_1.thickness_mm.mean()) - 10.0) < 0.75
    assert abs(float(sl_2.thickness_mm.mean()) - 10.0) < 1.0
    assert abs(float(sl_1.thickness_mm.mean()) - float(sl_2.thickness_mm.mean())) < 1.0
