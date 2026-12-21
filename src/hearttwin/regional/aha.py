"""AHA 16-segment assignment and systolic thickening (S5-02, S5-03, S5-04).

Convention (recorded in docs/adr/0004-aha-segment-orientation.md):
- Short-axis masks use ACDC labels: 1=RV, 2=MYO, 3=LV, in ``(row, col)`` image
  coordinates (``row`` downward, ``col`` rightward).
- Reference angle ``0`` is the **anterior RV insertion point** (the clockwise
  extreme of the MYO boundary adjacent to RV when viewed from the LV centroid in
  ``(row, col)`` image coordinates).
- Segment sweep proceeds counter-clockwise on screen from the anterior RV
  insertion through the septum: ``phi = (ref_angle - angle) % (2 * pi)``.
  - Basal (segments 1–6) and Mid (segments 7–12): 6 x 60° bins where
    ``phi in [0°, 60°)`` is anteroseptal (2 / 8), ``[60°, 120°)`` inferoseptal
    (3 / 9), ``[120°, 180°)`` inferior (4 / 10), ``[180°, 240°)`` inferolateral
    (5 / 11), ``[240°, 300°)`` anterolateral (6 / 12), ``[300°, 360°)`` anterior
    (1 / 7).
  - Apical (segments 13–16): 4 x 90° quadrants whose centers align with the
    four walls (60° septal = 14, 150° inferior = 15, 240° lateral = 16,
    330° anterior = 13), i.e. bin boundaries at 15°, 105°, 195°, 285° — a **15°**
    rotation of the 90° grid, not 45°. A literal 45° offset would center a
    quadrant at 90°, straddling the septal and inferior walls.
- Segment 17 (apical cap) is omitted because short-axis ACDC lacks long-axis
  views (Cerqueira et al. 2002).
"""

from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np
from scipy.ndimage import binary_dilation

from hearttwin.regional.thickness import ThicknessVolume

_STRUCT4 = np.array([[0, 1, 0], [1, 1, 1], [0, 1, 0]], dtype=bool)
_STRUCT8 = np.ones((3, 3), dtype=bool)

AHA_SEGMENT_NAMES: dict[int, str] = {
    1: "basal anterior",
    2: "basal anteroseptal",
    3: "basal inferoseptal",
    4: "basal inferior",
    5: "basal inferolateral",
    6: "basal anterolateral",
    7: "mid anterior",
    8: "mid anteroseptal",
    9: "mid inferoseptal",
    10: "mid inferior",
    11: "mid inferolateral",
    12: "mid anterolateral",
    13: "apical anterior",
    14: "apical septal",
    15: "apical inferior",
    16: "apical lateral",
}

AHA_TERRITORIES: dict[int, str] = {
    1: "LAD",
    2: "LAD",
    3: "RCA",
    4: "RCA",
    5: "LCx",
    6: "LCx",
    7: "LAD",
    8: "LAD",
    9: "RCA",
    10: "RCA",
    11: "LCx",
    12: "LCx",
    13: "LAD",
    14: "LAD",
    15: "RCA",
    16: "LCx",
}

_BASAL_ORDER = np.array([2, 3, 4, 5, 6, 1], dtype=np.int64)
_MID_ORDER = np.array([8, 9, 10, 11, 12, 7], dtype=np.int64)
_APICAL_ORDER = np.array([14, 15, 16, 13], dtype=np.int64)


SEGMENT_RING: dict[int, str] = {
    **{seg: "basal" for seg in range(1, 7)},
    **{seg: "mid" for seg in range(7, 13)},
    **{seg: "apical" for seg in range(13, 17)},
}

_RING_INDEX: dict[str, int] = {"basal": 0, "mid": 1, "apical": 2}


def segment_angle_windows_deg() -> dict[int, tuple[float, float]]:
    """Each segment's angular window in the sweep coordinate ``phi``, degrees.

    Derived from the bin orders used by :func:`segment_map` -- never written out
    by hand -- so the two cannot drift apart. Apical windows start at 15 deg and
    may wrap past 360.
    """
    windows: dict[int, tuple[float, float]] = {}
    for order in (_BASAL_ORDER, _MID_ORDER):
        for i, seg in enumerate(order):
            windows[int(seg)] = (60.0 * i, 60.0 * (i + 1))
    for i, seg in enumerate(_APICAL_ORDER):
        windows[int(seg)] = (15.0 + 90.0 * i, 15.0 + 90.0 * (i + 1))
    return windows


def _arcs(window: tuple[float, float]) -> list[tuple[float, float]]:
    """Split a possibly wrapping window into 0-360 arcs."""
    lo, hi = window
    lo %= 360.0
    hi = lo + (window[1] - window[0])
    return [(lo, 360.0), (0.0, hi - 360.0)] if hi > 360.0 else [(lo, hi)]


def _angular_overlap_deg(a: tuple[float, float], b: tuple[float, float]) -> float:
    return max(
        (0.0, *(min(x2, y2) - max(x1, y1) for x1, x2 in _arcs(a) for y1, y2 in _arcs(b))),
    )


def segment_neighbours() -> dict[int, frozenset[int]]:
    """Bull's-eye adjacency of AHA segments 1-16.

    Two segments touch when they sit in the **same ring** and their angular
    windows share a boundary, or in **adjacent rings** with genuinely
    overlapping windows (a shared boundary alone is a diagonal, not a
    neighbour). That yields the familiar picture: 2 borders 1, 3 and 8; apical
    septal 14 borders 13, 15 and the two mid-septal segments 8 and 9.

    Used by :func:`hearttwin.regional.zscore.flags` to require a contiguous
    group before reporting low thickening, instead of treating 16 segments as 16
    independent tests.
    """
    windows = segment_angle_windows_deg()
    out: dict[int, set[int]] = {seg: set() for seg in range(1, 17)}
    for a in range(1, 17):
        for b in range(1, 17):
            if a == b:
                continue
            ring_gap = abs(_RING_INDEX[SEGMENT_RING[a]] - _RING_INDEX[SEGMENT_RING[b]])
            if ring_gap > 1:
                continue
            overlap = _angular_overlap_deg(windows[a], windows[b])
            touches = _angular_overlap_deg(
                (windows[a][0] - 1e-6, windows[a][1] + 1e-6), windows[b]
            ) > 0.0
            if (ring_gap == 0 and touches) or (ring_gap == 1 and overlap > 1e-9):
                out[a].add(b)
    return {seg: frozenset(vals) for seg, vals in out.items()}


def contiguous_groups(segments: set[int] | frozenset[int]) -> list[frozenset[int]]:
    """Split a set of segments into bull's-eye-connected groups."""
    nb = segment_neighbours()
    remaining = set(int(s) for s in segments)
    groups: list[frozenset[int]] = []
    while remaining:
        seed = remaining.pop()
        group = {seed}
        frontier = [seed]
        while frontier:
            cur = frontier.pop()
            for other in nb[cur] & remaining:
                remaining.discard(other)
                group.add(other)
                frontier.append(other)
        groups.append(frozenset(group))
    return sorted(groups, key=lambda g: (-len(g), min(g)))


@dataclass(frozen=True)
class RVInsertionResult:
    """Detected (or inherited) RV insertion landmark on a single short-axis slice."""

    angle_rad: float
    point_rc: tuple[int, int] | None
    inferior_angle_rad: float | None
    inferior_point_rc: tuple[int, int] | None
    arc_span_deg: float | None
    inherited: bool = False
    source_slice_idx: int | None = None


@dataclass(frozen=True)
class SegmentStat:
    """Summary of wall thickness measurements inside one AHA segment."""

    segment: int
    name: str
    mean_mm: float
    std_mm: float
    n_points: int
    n_slices: int


@dataclass(frozen=True)
class SegmentMap:
    """AHA 16-segment assignment for every endocardial point in a ``ThicknessVolume``."""

    slice_segments: dict[int, np.ndarray]  # slice_idx -> (N,) segment id in 1..16
    thickness: ThicknessVolume
    rv_angles: dict[int, RVInsertionResult]
    thirds: dict[str, list[int]]  # {"basal": [...], "mid": [...], "apical": [...]}


def _wrap_pi(angle: float) -> float:
    return float(np.arctan2(np.sin(angle), np.cos(angle)))


def rv_insertion_details(myo: np.ndarray, lv: np.ndarray, rv: np.ndarray) -> RVInsertionResult | None:
    """Locate anterior and inferior RV-MYO insertion angles about the LV centroid.

    Returns ``None`` if RV, LV, or MYO is absent or if no MYO pixel lies within
    2 pixels of RV.
    """
    myo_b = np.asarray(myo, dtype=bool)
    lv_b = np.asarray(lv, dtype=bool)
    rv_b = np.asarray(rv, dtype=bool)
    if myo_b.ndim != 2 or lv_b.ndim != 2 or rv_b.ndim != 2:
        raise ValueError("Expected 2D masks for myo, lv, rv")
    if not (myo_b.any() and lv_b.any() and rv_b.any()):
        return None

    adj = myo_b & binary_dilation(rv_b, structure=_STRUCT4)
    if not adj.any():
        adj = myo_b & binary_dilation(rv_b, structure=_STRUCT8)
    if not adj.any():
        adj = myo_b & binary_dilation(rv_b, structure=_STRUCT8, iterations=2)
    if not adj.any():
        return None

    pts = np.argwhere(adj)
    lv_pts = np.argwhere(lv_b)
    rv_pts = np.argwhere(rv_b)
    lr, lc = float(lv_pts[:, 0].mean()), float(lv_pts[:, 1].mean())
    rr, rc = float(rv_pts[:, 0].mean()), float(rv_pts[:, 1].mean())

    rv_ang = float(np.arctan2(rr - lr, rc - lc))
    angs = np.arctan2(pts[:, 0] - lr, pts[:, 1] - lc)
    rel = (angs - rv_ang + np.pi) % (2.0 * np.pi) - np.pi

    idx_ant = int(np.argmax(rel))
    idx_inf = int(np.argmin(rel))
    ant_pt = (int(pts[idx_ant, 0]), int(pts[idx_ant, 1]))
    inf_pt = (int(pts[idx_inf, 0]), int(pts[idx_inf, 1]))

    return RVInsertionResult(
        angle_rad=_wrap_pi(float(angs[idx_ant])),
        point_rc=ant_pt,
        inferior_angle_rad=_wrap_pi(float(angs[idx_inf])),
        inferior_point_rc=inf_pt,
        arc_span_deg=float(np.degrees(rel[idx_ant] - rel[idx_inf])),
        inherited=False,
        source_slice_idx=None,
    )


def rv_insertion_angle(
    myo: np.ndarray,
    lv: np.ndarray,
    rv: np.ndarray,
    *,
    convention: str = "anterior",
) -> float:
    """Return the RV insertion angle (radians in ``(-pi, pi]``) about the LV centroid."""
    if convention not in ("anterior", "inferior"):
        raise ValueError(f"Unknown convention {convention!r}; expected 'anterior' or 'inferior'")
    details = rv_insertion_details(myo, lv, rv)
    if details is None:
        raise ValueError("Cannot determine RV insertion angle: no RV-MYO contact on slice")
    if convention == "anterior":
        return details.angle_rad
    assert details.inferior_angle_rad is not None
    return details.inferior_angle_rad


def rv_insertion_angles_volume(
    thickness: ThicknessVolume,
    myo_vol: np.ndarray,
    lv_vol: np.ndarray,
    rv_vol: np.ndarray,
) -> dict[int, RVInsertionResult]:
    """Compute RV insertion angles for all valid slices in ``thickness``.

    Slices without an RV mask (e.g. apex) inherit the angle from the nearest
    valid slice in base -> apex order, with ``inherited=True`` and
    ``source_slice_idx`` recorded.
    """
    if not thickness.slices:
        raise ValueError("Cannot compute RV insertion angles for an empty ThicknessVolume")

    myo_b = np.asarray(myo_vol, dtype=bool)
    lv_b = np.asarray(lv_vol, dtype=bool)
    rv_b = np.asarray(rv_vol, dtype=bool)

    raw: list[RVInsertionResult | None] = [
        rv_insertion_details(myo_b[sl.slice_idx], lv_b[sl.slice_idx], rv_b[sl.slice_idx]) for sl in thickness.slices
    ]
    valid_positions = [i for i, res in enumerate(raw) if res is not None]
    if not valid_positions:
        raise ValueError("No RV-MYO contact found in any slice of the volume")

    out: dict[int, RVInsertionResult] = {}
    for pos, sl in enumerate(thickness.slices):
        res = raw[pos]
        if res is not None:
            out[sl.slice_idx] = RVInsertionResult(
                angle_rad=res.angle_rad,
                point_rc=res.point_rc,
                inferior_angle_rad=res.inferior_angle_rad,
                inferior_point_rc=res.inferior_point_rc,
                arc_span_deg=res.arc_span_deg,
                inherited=False,
                source_slice_idx=sl.slice_idx,
            )
        else:
            nearest_pos = min(valid_positions, key=lambda vp: abs(vp - pos))
            donor = raw[nearest_pos]
            assert donor is not None
            donor_idx = thickness.slices[nearest_pos].slice_idx
            out[sl.slice_idx] = RVInsertionResult(
                angle_rad=donor.angle_rad,
                point_rc=None,
                inferior_angle_rad=donor.inferior_angle_rad,
                inferior_point_rc=None,
                arc_span_deg=None,
                inherited=True,
                source_slice_idx=donor_idx,
            )
    return out


def slice_thirds(n_slices: int) -> tuple[int, int, int]:
    """Deterministic split of ``n_slices`` into ``(basal, mid, apical)`` counts."""
    if n_slices <= 0:
        raise ValueError(f"n_slices must be positive, got {n_slices}")
    basal = math.ceil(n_slices / 3)
    apical = math.floor(n_slices / 3)
    mid = n_slices - basal - apical
    return basal, mid, apical


def segment_map(
    thickness: ThicknessVolume,
    rv_angle_per_slice: dict[int, float | RVInsertionResult],
    *,
    n_segments: int = 16,
) -> SegmentMap:
    """Assign each endocardial boundary point in ``thickness`` to AHA segment 1–16."""
    if n_segments != 16:
        raise ValueError(
            f"Only n_segments=16 is supported (segment 17 requires long-axis views); got {n_segments}"
        )
    n_slices = len(thickness.slices)
    if n_slices == 0:
        raise ValueError("Cannot build segment map from 0 valid slices")

    n_basal, n_mid, n_apical = slice_thirds(n_slices)
    basal_slices = thickness.slices[:n_basal]
    mid_slices = thickness.slices[n_basal : n_basal + n_mid]
    apical_slices = thickness.slices[n_basal + n_mid :]
    assert len(apical_slices) == n_apical

    thirds = {
        "basal": [sl.slice_idx for sl in basal_slices],
        "mid": [sl.slice_idx for sl in mid_slices],
        "apical": [sl.slice_idx for sl in apical_slices],
    }

    slice_segments: dict[int, np.ndarray] = {}
    rv_angles: dict[int, RVInsertionResult] = {}

    def _get_angle(slice_idx: int) -> float:
        if slice_idx not in rv_angle_per_slice:
            raise KeyError(f"Missing RV insertion angle for slice {slice_idx}")
        val = rv_angle_per_slice[slice_idx]
        if isinstance(val, RVInsertionResult):
            rv_angles[slice_idx] = val
            return val.angle_rad
        ang = float(val)
        rv_angles[slice_idx] = RVInsertionResult(
            angle_rad=ang,
            point_rc=None,
            inferior_angle_rad=None,
            inferior_point_rc=None,
            arc_span_deg=None,
            inherited=False,
            source_slice_idx=slice_idx,
        )
        return ang

    for sl in basal_slices:
        ref = _get_angle(sl.slice_idx)
        phi = (ref - sl.angles_rad) % (2.0 * np.pi)
        bins = (np.floor(phi / (np.pi / 3.0)).astype(np.int64)) % 6
        slice_segments[sl.slice_idx] = _BASAL_ORDER[bins]

    for sl in mid_slices:
        ref = _get_angle(sl.slice_idx)
        phi = (ref - sl.angles_rad) % (2.0 * np.pi)
        bins = (np.floor(phi / (np.pi / 3.0)).astype(np.int64)) % 6
        slice_segments[sl.slice_idx] = _MID_ORDER[bins]

    for sl in apical_slices:
        ref = _get_angle(sl.slice_idx)
        phi = (ref - sl.angles_rad) % (2.0 * np.pi)
        # 15° rotation of the 90° grid: boundaries 15°, 105°, 195°, 285°, so the
        # quadrant centers (60°, 150°, 240°, 330°) land on the four walls.
        shifted = (phi - (np.pi / 12.0)) % (2.0 * np.pi)
        bins = (np.floor(shifted / (np.pi / 2.0)).astype(np.int64)) % 4
        slice_segments[sl.slice_idx] = _APICAL_ORDER[bins]

    return SegmentMap(
        slice_segments=slice_segments,
        thickness=thickness,
        rv_angles=rv_angles,
        thirds=thirds,
    )


def aggregate_segments(smap: SegmentMap, *, min_points: int = 10) -> dict[int, SegmentStat]:
    """Aggregate wall thickness per AHA segment 1–16.

    Segments with fewer than ``min_points`` endocardial points across their slices
    report ``mean_mm = nan`` and ``std_mm = nan``.

    ``std_mm`` is the spread of thickness **over the endocardial boundary pixels
    inside the segment**. Those pixels are spatially correlated and oversampled,
    so it describes how uneven the wall is across the segment; it is not a
    standard error on ``mean_mm`` and must never be drawn as one.
    """
    grouped_vals: dict[int, list[np.ndarray]] = {seg: [] for seg in range(1, 17)}
    slice_counts: dict[int, int] = {seg: 0 for seg in range(1, 17)}

    for sl in smap.thickness.slices:
        segs = smap.slice_segments[sl.slice_idx]
        for seg in range(1, 17):
            mask = segs == seg
            if mask.any():
                grouped_vals[seg].append(sl.thickness_mm[mask])
                slice_counts[seg] += 1

    stats: dict[int, SegmentStat] = {}
    for seg in range(1, 17):
        chunks = grouped_vals[seg]
        if not chunks:
            stats[seg] = SegmentStat(
                segment=seg,
                name=AHA_SEGMENT_NAMES[seg],
                mean_mm=float("nan"),
                std_mm=float("nan"),
                n_points=0,
                n_slices=0,
            )
            continue
        vals = np.concatenate(chunks)
        n_pts = int(vals.size)
        if n_pts < min_points:
            mean_mm = float("nan")
            std_mm = float("nan")
        else:
            mean_mm = float(vals.mean())
            std_mm = float(vals.std(ddof=1)) if n_pts > 1 else 0.0
        stats[seg] = SegmentStat(
            segment=seg,
            name=AHA_SEGMENT_NAMES[seg],
            mean_mm=mean_mm,
            std_mm=std_mm,
            n_points=n_pts,
            n_slices=slice_counts[seg],
        )
    return stats


def segment_thickening(
    segments_ed: dict[int, SegmentStat],
    segments_es: dict[int, SegmentStat],
) -> dict[int, float]:
    """Systolic wall thickening (%) per segment: ``(T_ES - T_ED) / T_ED * 100``."""
    out: dict[int, float] = {}
    for seg in range(1, 17):
        ed = segments_ed[seg].mean_mm if seg in segments_ed else float("nan")
        es = segments_es[seg].mean_mm if seg in segments_es else float("nan")
        if np.isfinite(ed) and np.isfinite(es) and ed > 0.0:
            out[seg] = float((es - ed) / ed * 100.0)
        else:
            out[seg] = float("nan")
    return out
