"""Schema, unit, reference-fitting, and flag tests for Module 5 (S5-05, S5-06, S5-07)."""

from __future__ import annotations

import math

import numpy as np
import pytest

from hearttwin.regional.aha import AHA_SEGMENT_NAMES, SegmentStat
from hearttwin.regional.features import M6_FEATURE_KEYS, analyze_masks, m6_features
from hearttwin.regional.zscore import fit_normal_reference, flags, z_scores


def _make_stats(vals: dict[int, float]) -> dict[int, SegmentStat]:
    return {
        seg: SegmentStat(
            segment=seg,
            name=AHA_SEGMENT_NAMES[seg],
            mean_mm=vals[seg],
            std_mm=0.5,
            n_points=25,
            n_slices=2,
        )
        for seg in range(1, 17)
    }


def test_m6_features_schema_and_values():
    ed = _make_stats({s: 8.0 if s != 1 else 16.0 for s in range(1, 17)})
    es = _make_stats({s: 12.0 if s != 1 else 16.0 for s in range(1, 17)})
    feats = m6_features(ed, es)

    assert tuple(feats.keys()) == M6_FEATURE_KEYS
    assert feats["wt_ed_max"] == pytest.approx(16.0)
    assert feats["wt_ed_mean"] == pytest.approx((15 * 8.0 + 16.0) / 16.0)
    assert feats["wt_ed_std"] > 0.0
    # Segment 1 has 0% thickening, segments 2..16 have 50% thickening
    assert feats["thickening_min"] == pytest.approx(0.0)
    assert feats["thickening_mean"] == pytest.approx(15 * 50.0 / 16.0)
    assert feats["thickening_std"] > 0.0


def test_m6_features_handles_nans():
    ed = _make_stats({s: (float("nan") if s == 16 else 10.0) for s in range(1, 17)})
    es = _make_stats({s: 15.0 for s in range(1, 17)})
    feats = m6_features(ed, es)

    assert feats["wt_ed_max"] == pytest.approx(10.0)
    assert feats["wt_ed_mean"] == pytest.approx(10.0)
    assert feats["wt_ed_std"] == pytest.approx(0.0)
    assert feats["thickening_mean"] == pytest.approx(50.0)
    assert feats["thickening_min"] == pytest.approx(50.0)
    assert math.isclose(feats["thickening_std"], 0.0, abs_tol=1e-9)


def test_normal_reference_and_leakage_guard():
    pids = ["patient061", "patient062", "patient021"]
    groups = {"patient061": "NOR", "patient062": "NOR", "patient021": "HCM"}
    ed_all = {
        "patient061": {s: 7.0 for s in range(1, 17)},
        "patient062": {s: 9.0 for s in range(1, 17)},
        "patient021": {s: 18.0 for s in range(1, 17)},
    }
    th_all = {
        "patient061": {s: 60.0 for s in range(1, 17)},
        "patient062": {s: 80.0 for s in range(1, 17)},
        "patient021": {s: 40.0 for s in range(1, 17)},
    }

    ref = fit_normal_reference(ed_all, th_all, pids, groups=groups, group="NOR")
    assert ref.label == "ACDC-normal reference"
    assert ref.patient_ids == ("patient061", "patient062")
    assert ref.segments[1].ed_mean_mm == pytest.approx(8.0)
    assert ref.segments[1].ed_std_mm == pytest.approx(np.std([7.0, 9.0], ddof=1))
    assert ref.segments[1].thickening_p5_pct == pytest.approx(61.0)

    # Test-patient ID must fail loudly
    with pytest.raises(ValueError, match="Leakage guard"):
        fit_normal_reference({"patient101": ed_all["patient061"]}, {"patient101": th_all["patient061"]}, ["patient101"])


def _nor_reference():
    """Five synthetic NOR training patients: mean ED 7.0-9.0 mm, thickening 50-70%."""
    pids = [f"patient{i:03d}" for i in range(61, 66)]
    ed_all = {pid: {s: 7.0 + idx * 0.5 for s in range(1, 17)} for idx, pid in enumerate(pids)}
    th_all = {pid: {s: 50.0 + idx * 5.0 for s in range(1, 17)} for idx, pid in enumerate(pids)}
    return fit_normal_reference(ed_all, th_all, pids)


def test_zscores_and_hypertrophy_flag():
    ref = _nor_reference()
    p_ed = {s: (16.5 if s == 2 else 8.0) for s in range(1, 17)}
    p_th = {s: 60.0 for s in range(1, 17)}

    zs = z_scores(p_ed, ref, metric="ed_mm")
    assert zs[2] > 5.0
    assert abs(zs[1]) < 1e-6

    codes = {(f.code, f.segment) for f in flags(p_ed, p_th, ref, ef_pct=30.0)}
    assert ("HYPERTROPHY", 2) in codes


def test_low_thickening_needs_adjacent_segments():
    """M5-Q04: one low segment out of sixteen is noise; a contiguous patch is a finding."""
    ref = _nor_reference()
    p_ed = {s: 8.0 for s in range(1, 17)}

    lone = {s: (5.0 if s == 3 else 60.0) for s in range(1, 17)}
    assert not [f for f in flags(p_ed, lone, ref) if f.code == "LOW_THICKENING"]

    # 3 and 9 are radial neighbours (basal inferoseptal / mid inferoseptal).
    pair = {s: (5.0 if s in (3, 9) else 60.0) for s in range(1, 17)}
    flagged = {f.segment for f in flags(p_ed, pair, ref) if f.code == "LOW_THICKENING"}
    assert flagged == {3, 9}

    # Two low segments on opposite walls are two groups of one: still no flag.
    split = {s: (5.0 if s in (2, 5) else 60.0) for s in range(1, 17)}
    assert not [f for f in flags(p_ed, split, ref) if f.code == "LOW_THICKENING"]

    # The message explains itself: threshold, group size and members.
    msg = next(f for f in flags(p_ed, pair, ref) if f.code == "LOW_THICKENING").message
    assert "sigma" in msg and "adjacent group of 2" in msg and "3, 9" in msg


def test_low_thickening_uses_the_parametric_bound():
    """mu - 1.645 sigma, not a p5 interpolated between the two smallest of n = 20."""
    ref = _nor_reference()
    seg = ref.segments[1]
    assert seg.thickening_low_pct == pytest.approx(
        seg.thickening_mean_pct - 1.645 * seg.thickening_std_pct
    )
    p_ed = {s: 8.0 for s in range(1, 17)}
    just_below = seg.thickening_low_pct - 0.1
    vals = {s: (just_below if s in (3, 9) else 60.0) for s in range(1, 17)}
    found = [f for f in flags(p_ed, vals, ref) if f.code == "LOW_THICKENING"]
    assert {f.segment for f in found} == {3, 9}
    assert all(f.threshold == pytest.approx(seg.thickening_low_pct) for f in found)

    just_above = {s: (seg.thickening_low_pct + 0.1) for s in range(1, 17)}
    assert not [f for f in flags(p_ed, just_above, ref) if f.code == "LOW_THICKENING"]


def test_thin_wall_gate_comes_from_the_reference_cohort():
    """M5-Q04: the 12 mm literature constant sat above the normal mean, so it gated nothing."""
    ref = _nor_reference()
    assert ref.mean_ed_mm == pytest.approx(8.0)
    assert ref.thin_wall_gate_mm == pytest.approx(8.0 - 2.0 * ref.mean_ed_std_mm)
    assert ref.thin_wall_gate_mm < ref.mean_ed_mm

    p_th = {s: 60.0 for s in range(1, 17)}
    normal_thickness = {s: 8.0 for s in range(1, 17)}
    # Low EF alone is no longer enough: the wall must also be thin for this cohort.
    assert not [f for f in flags(normal_thickness, p_th, ref, ef_pct=25.0) if f.code == "THIN_WALL"]

    thin = {s: ref.thin_wall_gate_mm - 0.5 for s in range(1, 17)}
    assert [f for f in flags(thin, p_th, ref, ef_pct=25.0) if f.code == "THIN_WALL"]
    # THIN_WALL is a strict subset of LOW_EF, which names the pumping half on its own.
    assert [f for f in flags(thin, p_th, ref, ef_pct=25.0) if f.code == "LOW_EF"]
    assert [f for f in flags(normal_thickness, p_th, ref, ef_pct=25.0) if f.code == "LOW_EF"]
    assert not [f for f in flags(normal_thickness, p_th, ref, ef_pct=60.0) if f.code == "LOW_EF"]
    # Thin wall with preserved EF is not the DCM pattern either.
    assert not [f for f in flags(thin, p_th, ref, ef_pct=60.0) if f.code == "THIN_WALL"]
    # An explicit override still wins, for reproducing the old behaviour.
    assert [
        f for f in flags(normal_thickness, p_th, ref, ef_pct=25.0, thin_wall_mm=12.0) if f.code == "THIN_WALL"
    ]


def test_segment_adjacency_matches_the_bullseye():
    from hearttwin.regional.aha import contiguous_groups, segment_neighbours

    nb = segment_neighbours()
    assert nb[2] == frozenset({1, 3, 8})          # basal ring + radial to mid
    assert nb[14] == frozenset({8, 9, 13, 15})    # apical septal borders both mid-septal segments
    assert all(seg not in nb[seg] for seg in range(1, 17))
    for a in range(1, 17):                         # symmetry
        for b in nb[a]:
            assert a in nb[b]
    assert contiguous_groups({2, 3, 9}) == [frozenset({2, 3, 9})]
    assert contiguous_groups({2, 5}) == [frozenset({2}), frozenset({5})]
    assert contiguous_groups(set()) == []


def test_hypertrophy_flag_includes_the_threshold_itself():
    """The clinical criterion is >= 15 mm; at 0.70-1.92 mm spacing the edge is one step wide."""
    pids = [f"patient{i:03d}" for i in range(61, 66)]
    ed_all = {pid: {s: 7.0 + idx * 0.5 for s in range(1, 17)} for idx, pid in enumerate(pids)}
    th_all = {pid: {s: 50.0 + idx * 5.0 for s in range(1, 17)} for idx, pid in enumerate(pids)}
    ref = fit_normal_reference(ed_all, th_all, pids)

    on_threshold = {s: (15.0 if s == 2 else 8.0) for s in range(1, 17)}
    th = {s: 60.0 for s in range(1, 17)}
    codes = {(f.code, f.segment) for f in flags(on_threshold, th, ref)}
    assert ("HYPERTROPHY", 2) in codes

    below = {s: (14.9 if s == 2 else 8.0) for s in range(1, 17)}
    assert not [f for f in flags(below, th, ref) if f.code == "HYPERTROPHY"]


def test_zscores_refuse_thickness_where_a_percentage_is_meant():
    """M5-Q01: a SegmentStat carries mm only, so it cannot be z-scored against thickening."""
    pids = [f"patient{i:03d}" for i in range(61, 66)]
    ed_all = {pid: {s: 7.0 + idx * 0.5 for s in range(1, 17)} for idx, pid in enumerate(pids)}
    th_all = {pid: {s: 50.0 + idx * 5.0 for s in range(1, 17)} for idx, pid in enumerate(pids)}
    ref = fit_normal_reference(ed_all, th_all, pids)

    stats = _make_stats({s: 8.0 for s in range(1, 17)})
    with pytest.raises(TypeError, match="thickness in mm only"):
        z_scores(stats, ref, metric="thickening_pct")
    # The same stats are fine for the metric they actually describe.
    assert math.isfinite(z_scores(stats, ref, metric="ed_mm")[1])


def test_no_zscore_key_reaches_m6():
    """M5-Q01 Option A, enforced rather than documented: features 10-15 are raw mm and %."""
    ed = _make_stats({s: 8.0 for s in range(1, 17)})
    es = _make_stats({s: 12.0 for s in range(1, 17)})
    feats = m6_features(ed, es)
    assert set(feats) == set(M6_FEATURE_KEYS)
    for key in feats:
        assert not key.endswith("_z"), f"{key} looks like a z-score crossing into M6"
        assert "z_" not in key and "zscore" not in key.lower()


def _two_phase_masks() -> tuple[np.ndarray, np.ndarray, tuple[float, float, float]]:
    n_z, h, w = 5, 96, 96
    cy, cx = (h - 1) / 2.0, (w - 1) / 2.0
    yy, xx = np.ogrid[:h, :w]
    dist = np.hypot(yy - cy, xx - cx)

    def frame(r_in: float, r_out: float) -> np.ndarray:
        m = np.zeros((h, w), dtype=np.uint8)
        m[(dist > r_in) & (dist <= r_out)] = 2  # MYO
        m[dist <= r_in] = 3  # LV
        ang = np.arctan2(yy - cy, xx - cx)
        arc = np.abs(np.abs(ang) - np.pi) <= np.deg2rad(45.0)
        m[arc & (dist > r_out) & (dist <= r_out + 6.0)] = 1  # RV
        return m

    mask_ed = np.stack([frame(16.0, 24.0 - 0.6 * k) for k in range(n_z)])
    mask_es = np.stack([frame(11.0, 24.0 - 0.6 * k) for k in range(n_z)])
    return mask_ed, mask_es, (8.0, 1.5, 1.5)


def test_lv_ef_matches_m1_formula():
    """M5-Q03 Option A: EF comes from the same masks through M1's own function."""
    from hearttwin.metrics.function import ejection_fraction_pct
    from hearttwin.metrics.volumes import structure_volumes_ml

    mask_ed, mask_es, spacing = _two_phase_masks()
    res = analyze_masks(mask_ed, mask_es, spacing, pid="phantom", group="NOR")

    expected = ejection_fraction_pct(
        structure_volumes_ml(mask_ed, spacing)["LV"],
        structure_volumes_ml(mask_es, spacing)["LV"],
    )
    assert res.lv_ef_pct == pytest.approx(expected, abs=1e-9)
    assert 0.0 < res.lv_ef_pct < 100.0


def test_patient_json_records_spacing_and_slice_order():
    mask_ed, mask_es, spacing = _two_phase_masks()
    res = analyze_masks(mask_ed, mask_es, spacing, pid="phantom", group="NOR")
    payload = res.to_dict()

    assert payload["spacing_mm"] == {"dz": 8.0, "dy": 1.5, "dx": 1.5}
    assert payload["slice_order"]["ed_source"] in {"epicardial_area", "affine", "array_order_assumed"}
    assert "std_mm" in payload["notes"]
