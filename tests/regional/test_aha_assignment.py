"""AHA 16-segment numbering, RV-insertion orientation, and slice-third tests (S5-03, S5-04)."""

from __future__ import annotations

import numpy as np
import pytest

from hearttwin.regional.aha import (
    aggregate_segments,
    rv_insertion_angle,
    rv_insertion_angles_volume,
    segment_map,
    slice_thirds,
)
from hearttwin.regional.thickness import wall_thickness_volume


def _synthetic_heart_volume(
    *,
    n_z: int = 9,
    h: int = 128,
    w: int = 128,
    rv_center_deg: float = 150.0,
    rv_span_deg: float = 100.0,
    thick_offset_deg: float | None = None,
    drop_rv_on_apex: bool = False,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Build a synthetic 3D ring with RV at ``rv_center_deg`` (image atan2) and optional thickened wall."""
    cy, cx = (h - 1) / 2.0, (w - 1) / 2.0
    yy, xx = np.ogrid[:h, :w]
    dist = np.hypot(yy - cy, xx - cx)
    ang = np.arctan2(yy - cy, xx - cx)

    r_in = 16.0
    r_out_base = 24.0
    r_out = np.full((h, w), r_out_base, dtype=np.float64)
    if thick_offset_deg is not None:
        target = np.deg2rad(thick_offset_deg)
        diff = np.abs((ang - target + np.pi) % (2 * np.pi) - np.pi)
        r_out = np.where(diff <= np.deg2rad(45.0), 32.0, r_out_base)

    lv_2d = dist <= r_in
    myo_2d = (dist > r_in) & (dist <= r_out)

    rv_ang = np.deg2rad(rv_center_deg)
    rel_rv = np.abs((ang - rv_ang + np.pi) % (2 * np.pi) - np.pi)
    rv_2d = (
        (rel_rv <= np.deg2rad(rv_span_deg / 2.0))
        & (dist > r_out_base - 0.5)
        & (dist <= r_out_base + 7.0)
        & (~myo_2d)
    )

    myo = np.broadcast_to(myo_2d, (n_z, h, w)).copy()
    lv = np.broadcast_to(lv_2d, (n_z, h, w)).copy()
    rv = np.broadcast_to(rv_2d, (n_z, h, w)).copy()
    if drop_rv_on_apex:
        rv[-3:] = False
    return myo, lv, rv


def test_segment_count_and_anatomy():
    # RV centered at +150 deg (lower-left in image coords, spanning 100..200 deg).
    # Anterior RV insertion is at +200 deg (~ -160 deg, upper-left).
    myo, lv, rv = _synthetic_heart_volume(n_z=9, rv_center_deg=150.0, rv_span_deg=100.0)
    tv = wall_thickness_volume(myo, lv, (8.0, 1.0, 1.0))
    rv_angs = rv_insertion_angles_volume(tv, myo, lv, rv)
    smap = segment_map(tv, rv_angs, n_segments=16)

    assert len(smap.thirds["basal"]) == 3
    assert len(smap.thirds["mid"]) == 3
    assert len(smap.thirds["apical"]) == 3

    for z in smap.thirds["basal"]:
        assert set(np.unique(smap.slice_segments[z]).tolist()) == {1, 2, 3, 4, 5, 6}
    for z in smap.thirds["mid"]:
        assert set(np.unique(smap.slice_segments[z]).tolist()) == {7, 8, 9, 10, 11, 12}
    for z in smap.thirds["apical"]:
        assert set(np.unique(smap.slice_segments[z]).tolist()) == {13, 14, 15, 16}

    # Points adjacent to RV must fall in septal segments (2, 3 / 8, 9 / 14)
    z_mid = smap.thirds["mid"][1]
    sl_mid = next(s for s in tv.slices if s.slice_idx == z_mid)
    segs_mid = smap.slice_segments[z_mid]
    septal_mask = np.isin(segs_mid, [8, 9])
    septal_pts = sl_mid.points[septal_mask]
    septal_angs = np.arctan2(septal_pts[:, 0] - sl_mid.lv_centroid[0], septal_pts[:, 1] - sl_mid.lv_centroid[1])
    # All septal points should lie near +150 deg (within 65 deg of RV center)
    rel = np.abs((septal_angs - np.deg2rad(150.0) + np.pi) % (2 * np.pi) - np.pi)
    assert float(np.mean(rel)) < np.deg2rad(40.0)


def test_rotation_invariance():
    """Rotating the entire heart + RV keeps the thickened septal wall in segments 2,3 / 8,9 / 14."""
    for rv_deg in (150.0, -90.0, 15.0):
        myo, lv, rv = _synthetic_heart_volume(
            n_z=9,
            rv_center_deg=rv_deg,
            rv_span_deg=100.0,
            thick_offset_deg=rv_deg,  # thicken right at the middle of the septum
        )
        tv = wall_thickness_volume(myo, lv, (8.0, 1.0, 1.0))
        rv_angs = rv_insertion_angles_volume(tv, myo, lv, rv)
        smap = segment_map(tv, rv_angs)
        stats = aggregate_segments(smap)

        # Septum is segments (2, 3), (8, 9), 14 -> thickened compared to lateral (5, 6), (11, 12), 16
        sep_mean = np.mean([stats[s].mean_mm for s in (2, 3, 8, 9, 14)])
        lat_mean = np.mean([stats[s].mean_mm for s in (5, 6, 11, 12, 16)])
        assert sep_mean > lat_mean + 2.5
        # Septal segments must be strictly thicker than anterior/inferior/lateral non-septal walls
        assert stats[14].mean_mm > max(stats[13].mean_mm, stats[15].mean_mm, stats[16].mean_mm) + 2.0


def test_rv_angle_inheritance():
    myo, lv, rv = _synthetic_heart_volume(n_z=9, drop_rv_on_apex=True)
    tv = wall_thickness_volume(myo, lv, (8.0, 1.0, 1.0))
    rv_angs = rv_insertion_angles_volume(tv, myo, lv, rv)

    for z in range(6):
        assert rv_angs[z].inherited is False
    for z in range(6, 9):
        assert rv_angs[z].inherited is True
        assert rv_angs[z].source_slice_idx == 5
        assert rv_angs[z].angle_rad == pytest.approx(rv_angs[5].angle_rad)


def _tapered_stack(n_z: int = 9, *, apex_first: bool) -> tuple[np.ndarray, np.ndarray]:
    """Ring stack whose epicardium tapers, so base and apex are distinguishable."""
    h = w = 128
    cy, cx = (h - 1) / 2.0, (w - 1) / 2.0
    yy, xx = np.ogrid[:h, :w]
    dist = np.hypot(yy - cy, xx - cx)
    myo_slices, lv_slices = [], []
    for k in range(n_z):
        r_out = 24.0 - 0.6 * k  # widest at index 0
        myo_slices.append((dist > 16.0) & (dist <= r_out))
        lv_slices.append(dist <= 16.0)
    myo = np.stack(myo_slices[::-1] if apex_first else myo_slices)
    lv = np.stack(lv_slices[::-1] if apex_first else lv_slices)
    return myo, lv


def test_slice_thirds():
    assert slice_thirds(6) == (2, 2, 2)
    assert slice_thirds(7) == (3, 2, 2)
    assert slice_thirds(8) == (3, 3, 2)
    assert slice_thirds(9) == (3, 3, 3)
    assert slice_thirds(10) == (4, 3, 3)


def test_epicardial_area_decides_base_to_apex():
    """The taper is the authority: a stack stored apex-first is traversed in reverse."""
    myo, lv = _tapered_stack(apex_first=False)
    tv = wall_thickness_volume(myo, lv, (8.0, 1.0, 1.0))
    assert tv.slice_order_source == "epicardial_area"
    assert tv.slice_order_reversed is False
    assert [s.slice_idx for s in tv.slices] == list(range(9))

    myo_rev, lv_rev = _tapered_stack(apex_first=True)
    tv_rev = wall_thickness_volume(myo_rev, lv_rev, (8.0, 1.0, 1.0))
    assert tv_rev.slice_order_source == "epicardial_area"
    assert tv_rev.slice_order_reversed is True
    assert [s.slice_idx for s in tv_rev.slices] == list(range(8, -1, -1))
    # Widest epicardium first, whichever way the stack was stored.
    first_area = int((myo_rev[tv_rev.slices[0].slice_idx] | lv_rev[tv_rev.slices[0].slice_idx]).sum())
    last_area = int((myo_rev[tv_rev.slices[-1].slice_idx] | lv_rev[tv_rev.slices[-1].slice_idx]).sum())
    assert first_area > last_area


def test_affine_only_decides_when_it_encodes_geometry():
    """A prism cannot be judged by area, so a real affine decides -- a placeholder may not.

    In RAS a positive ``affine[2, 2]`` means increasing index runs inferior ->
    superior, i.e. apex -> base, so base -> apex traversal must be reversed. ACDC's
    bare ``diag(-1, -1, 1)`` carries no voxel size (spacing lives in pixdim only),
    so it is a placeholder and must not decide anything.
    """
    myo, lv, _ = _synthetic_heart_volume(n_z=9)  # untapered prism: area is inconclusive
    spacing = (8.0, 1.0, 1.0)

    geometric_up = np.diag([1.0, 1.0, 8.0, 1.0])  # column norms match (dx, dy, dz)
    tv_up = wall_thickness_volume(myo, lv, spacing, affine=geometric_up)
    assert tv_up.affine_encodes_geometry is True
    assert tv_up.slice_order_source == "affine"
    assert tv_up.slice_order_reversed is True
    assert [s.slice_idx for s in tv_up.slices] == list(range(8, -1, -1))

    geometric_down = np.diag([1.0, 1.0, -8.0, 1.0])
    tv_down = wall_thickness_volume(myo, lv, spacing, affine=geometric_down)
    assert tv_down.slice_order_source == "affine"
    assert tv_down.slice_order_reversed is False

    acdc_placeholder = np.diag([-1.0, -1.0, 1.0, 1.0])  # every ACDC patient
    tv_acdc = wall_thickness_volume(myo, lv, spacing, affine=acdc_placeholder)
    assert tv_acdc.affine_encodes_geometry is False
    assert tv_acdc.slice_order_source == "array_order_assumed"
    assert tv_acdc.slice_order_reversed is False


def test_missing_affine_is_recorded_not_assumed_silently():
    myo, lv, _ = _synthetic_heart_volume(n_z=9)
    tv = wall_thickness_volume(myo, lv, (8.0, 1.0, 1.0))
    assert tv.slice_order_source == "array_order_assumed"
    assert tv.affine_encodes_geometry is False


def test_rv_insertion_angle_errors():
    myo, lv, _ = _synthetic_heart_volume(n_z=1)
    empty_rv = np.zeros_like(myo[0])
    with pytest.raises(ValueError, match="no RV-MYO contact"):
        rv_insertion_angle(myo[0], lv[0], empty_rv)
    with pytest.raises(ValueError, match="Unknown convention"):
        rv_insertion_angle(myo[0], lv[0], np.ones_like(empty_rv), convention="posterior")
