"""Slice-wise left-ventricular wall thickness from binary MYO and LV masks (S5-01).

Thickness is defined per Khened et al. (2019) as the shortest Euclidean distance
from each endocardial boundary pixel to the epicardial exterior, evaluated via
``scipy.ndimage.distance_transform_edt`` with the NIfTI in-plane spacing
``(dy, dx)`` in millimetres.

Open or degenerate rings (basal outflow tract, apical cap without cavity, tiny
myocardium) are never silently patched: ``wall_thickness_slice`` raises
``OpenRingError`` with an explicit reason, and ``wall_thickness_volume`` records
them in ``excluded``.

Resolution. The transform is pixel-centred, so thickness is quantised at the
in-plane spacing, which in the ACDC training cohort runs **0.70-1.92 mm**
(19 distinct values; patient057 at 0.703 mm, patient043 at 1.920 mm) rather than
the 1.37-1.68 mm quoted in the challenge paper. Sampling on the inner MYO
boundary leaves a sub-pixel *underestimate* of 0.1-0.4 mm on a known annulus
(M5-Q02); because that offset is roughly constant in millimetres, the derived
thickening percentage carries a spacing-dependent positive bias -- see
``tests/regional/test_phantoms.py::test_thickening_bias_across_spacings``.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from scipy.ndimage import binary_dilation, binary_fill_holes, distance_transform_edt, label

from hearttwin.metrics.volumes import validate_spacing

_STRUCT4 = np.array([[0, 1, 0], [1, 1, 1], [0, 1, 0]], dtype=bool)

EXCLUSION_REASONS: frozenset[str] = frozenset({"no_cavity", "apical_dot", "myo_too_small", "open_base"})


class OpenRingError(ValueError):
    """Raised when a 2D slice cannot form a closed myocardial ring around an LV cavity."""

    def __init__(self, reason: str, message: str | None = None) -> None:
        if reason not in EXCLUSION_REASONS:
            raise ValueError(f"Unknown exclusion reason {reason!r}; expected one of {sorted(EXCLUSION_REASONS)}")
        self.reason = reason
        super().__init__(message or f"Slice excluded ({reason})")


@dataclass(frozen=True)
class ThicknessSlice:
    """Per-slice endocardial boundary thickness measurements."""

    slice_idx: int
    points: np.ndarray  # (N, 2) int64 (row, col)
    thickness_mm: np.ndarray  # (N,) float64
    angles_rad: np.ndarray  # (N,) float64, atan2(row - cy, col - cx)
    lv_centroid: tuple[float, float]  # (row, col)
    spacing_xy: tuple[float, float]  # (dy, dx) in mm


@dataclass(frozen=True)
class ExcludedSlice:
    """Record of a slice excluded during volume thickness computation."""

    slice_idx: int
    reason: str


SLICE_ORDER_SOURCES: frozenset[str] = frozenset({"epicardial_area", "affine", "array_order_assumed"})


@dataclass(frozen=True)
class ThicknessVolume:
    """Per-volume wall thickness results, ordered base -> apex.

    ``slice_order_source`` records *how* base -> apex was established:
    ``"epicardial_area"`` (the authority: the epicardium is widest at the base),
    ``"affine"`` (a header that genuinely encodes geometry), or
    ``"array_order_assumed"`` (neither available -- the order is a guess and is
    reported as such, because M5 Spec S5-03 step 2 forbids assuming it silently).
    """

    slices: list[ThicknessSlice]
    excluded: list[ExcludedSlice]
    spacing: tuple[float, float, float]  # (dz, dy, dx) in mm
    slice_order_reversed: bool = False
    slice_order_source: str = "array_order_assumed"
    affine_encodes_geometry: bool = False


def _validate_spacing_xy(spacing_xy: tuple[float, float]) -> tuple[float, float]:
    values = tuple(float(v) for v in spacing_xy)
    if len(values) != 2:
        raise ValueError(f"spacing_xy must have 2 values (dy, dx), got {spacing_xy!r}")
    for name, v in zip(("dy", "dx"), values, strict=True):
        if not np.isfinite(v) or v <= 0:
            raise ValueError(f"spacing {name}={v!r} must be finite and > 0 (spacing_xy={spacing_xy!r})")
    return values  # type: ignore[return-value]


def _affine_encodes_geometry(
    affine: np.ndarray,
    spacing: tuple[float, float, float],
    *,
    rtol: float = 0.05,
) -> bool:
    """True when the affine's column norms match the header spacing.

    ACDC ships a bare ``diag(-1, -1, 1)`` affine: unit columns that carry no
    voxel size, and therefore no trustworthy slice direction either (the real
    spacing lives only in ``pixdim`` -- see ``hearttwin.io.nifti``). Such an
    affine is a placeholder, so its sign must not decide base vs apex.
    """
    dz, dy, dx = spacing
    norms = np.linalg.norm(np.asarray(affine, dtype=np.float64)[:3, :3], axis=0)
    return bool(np.allclose(norms, (dx, dy, dz), rtol=rtol, atol=1e-3))


def epicardial_area_order_reversed(
    myo: np.ndarray,
    lv: np.ndarray,
    *,
    margin: float = 0.10,
) -> bool | None:
    """Is array order apex -> base, judged by epicardial area per slice?

    The LV epicardium is widest at the base and tapers to the apex, so the
    half of the stack with the larger mean ``myo | lv`` area is the basal half.
    Returns ``True`` when index order runs apex -> base (traversal must be
    reversed), ``False`` when it already runs base -> apex, and ``None`` when
    the two halves differ by less than ``margin`` (a synthetic prism, or a stack
    too short to taper), in which case the caller must fall back.
    """
    areas = (np.asarray(myo, dtype=bool) | np.asarray(lv, dtype=bool)).reshape(len(myo), -1).sum(axis=1)
    nz = np.flatnonzero(areas > 0)
    if nz.size < 2:
        return None
    vals = areas[nz].astype(np.float64)
    half = max(1, vals.size // 2)
    first = float(vals[:half].mean())
    last = float(vals[-half:].mean())
    denom = max(first, last)
    if denom <= 0 or abs(first - last) / denom < margin:
        return None
    return bool(last > first)


def wall_thickness_slice(
    myo: np.ndarray,
    lv: np.ndarray,
    spacing_xy: tuple[float, float],
    *,
    min_myo_pixels: int = 10,
    slice_idx: int = 0,
) -> ThicknessSlice:
    """Nearest-distance thickness, in mm, sampled on the inner endocardial MYO boundary.

    Parameters
    ----------
    myo:
        2D boolean (or 0/1) mask of the LV myocardium, shape ``(H, W)``.
    lv:
        2D boolean (or 0/1) mask of the LV cavity, shape ``(H, W)``.
    spacing_xy:
        In-plane pixel spacing ``(dy, dx)`` in millimetres.
    min_myo_pixels:
        Minimum myocardial pixel count required to accept a slice.
    slice_idx:
        Slice index recorded on the returned ``ThicknessSlice``.

    Raises
    ------
    OpenRingError
        If the slice has no cavity, is an apical dot, has fewer than
        ``min_myo_pixels`` MYO pixels, or has an open MYO ring.
    """
    myo_b = np.asarray(myo, dtype=bool)
    lv_b = np.asarray(lv, dtype=bool)
    if myo_b.ndim != 2 or lv_b.ndim != 2:
        raise ValueError(f"Expected 2D masks, got shapes myo={myo_b.shape}, lv={lv_b.shape}")
    if myo_b.shape != lv_b.shape:
        raise ValueError(f"Shape mismatch: myo={myo_b.shape} vs lv={lv_b.shape}")
    dy, dx = _validate_spacing_xy(spacing_xy)

    has_myo = bool(myo_b.any())
    has_lv = bool(lv_b.any())
    if not has_myo and not has_lv:
        raise OpenRingError("no_cavity", f"slice {slice_idx}: neither MYO nor LV present")
    if not has_lv:
        raise OpenRingError("apical_dot", f"slice {slice_idx}: MYO present without LV cavity")
    if int(myo_b.sum()) < min_myo_pixels:
        raise OpenRingError("myo_too_small", f"slice {slice_idx}: MYO has {int(myo_b.sum())} < {min_myo_pixels} pixels")

    # Ring closure check: any 4-connected background component touching the slice
    # border is "outside"; LV must not touch it and must lie inside hole-filled MYO.
    bg_labels, _ = label(~myo_b, structure=_STRUCT4)
    border_labels = np.unique(
        np.concatenate([bg_labels[0, :], bg_labels[-1, :], bg_labels[:, 0], bg_labels[:, -1]])
    )
    border_labels = border_labels[border_labels > 0]
    outside = np.isin(bg_labels, border_labels) if border_labels.size else np.zeros_like(myo_b)
    if (lv_b & outside).any():
        raise OpenRingError("open_base", f"slice {slice_idx}: LV cavity reaches image border through non-MYO")

    filled_myo = binary_fill_holes(myo_b)
    if (lv_b & ~filled_myo).any():
        raise OpenRingError("open_base", f"slice {slice_idx}: MYO ring does not enclose LV cavity")

    # Distance from each pixel inside the epicardium to the nearest exterior pixel.
    epi_mask = binary_fill_holes(myo_b | lv_b)
    dist = distance_transform_edt(epi_mask, sampling=(dy, dx))

    # Sample on the inner MYO boundary (MYO pixels 4-adjacent to LV) so an ideal
    # annulus of thickness T reports T rather than T + 1 pixel spacing.
    endo = myo_b & binary_dilation(lv_b, structure=_STRUCT4)
    if not endo.any():
        raise OpenRingError("open_base", f"slice {slice_idx}: no endocardial MYO-LV boundary pixels")

    points = np.argwhere(endo).astype(np.int64)
    lv_pts = np.argwhere(lv_b)
    lv_centroid = (float(lv_pts[:, 0].mean()), float(lv_pts[:, 1].mean()))
    angles_rad = np.arctan2(points[:, 0] - lv_centroid[0], points[:, 1] - lv_centroid[1]).astype(np.float64)
    thickness_mm = dist[points[:, 0], points[:, 1]].astype(np.float64)

    return ThicknessSlice(
        slice_idx=int(slice_idx),
        points=points,
        thickness_mm=thickness_mm,
        angles_rad=angles_rad,
        lv_centroid=lv_centroid,
        spacing_xy=(dy, dx),
    )


def wall_thickness_volume(
    myo: np.ndarray,
    lv: np.ndarray,
    spacing: tuple[float, float, float],
    *,
    affine: np.ndarray | None = None,
    min_myo_pixels: int = 10,
) -> ThicknessVolume:
    """Compute slice-wise wall thickness across a 3D ``(Z, H, W)`` volume, ordered base -> apex.

    Base -> apex is decided by epicardial area (widest at the base), which is the
    authority. Only when the stack does not taper (a synthetic prism) does the
    affine decide, and only when it genuinely encodes geometry: in RAS a positive
    ``affine[2, 2]`` means increasing index runs inferior -> superior, i.e.
    apex -> base, so traversal is **reversed** in that case. Failing both, array
    order is used and recorded as ``slice_order_source="array_order_assumed"``.
    """
    myo_b = np.asarray(myo, dtype=bool)
    lv_b = np.asarray(lv, dtype=bool)
    if myo_b.ndim != 3 or lv_b.ndim != 3:
        raise ValueError(f"Expected 3D masks (Z, H, W), got shapes myo={myo_b.shape}, lv={lv_b.shape}")
    if myo_b.shape != lv_b.shape:
        raise ValueError(f"Shape mismatch: myo={myo_b.shape} vs lv={lv_b.shape}")
    dz, dy, dx = validate_spacing(spacing)

    n_z = myo_b.shape[0]
    aff: np.ndarray | None = None
    if affine is not None:
        aff = np.asarray(affine, dtype=np.float64)
        if aff.shape != (4, 4):
            raise ValueError(f"Expected 4x4 affine matrix, got shape {aff.shape}")
    affine_geometric = bool(aff is not None and _affine_encodes_geometry(aff, (dz, dy, dx)))

    area_verdict = epicardial_area_order_reversed(myo_b, lv_b)
    if area_verdict is not None:
        slice_order_reversed = area_verdict
        slice_order_source = "epicardial_area"
    elif affine_geometric:
        assert aff is not None
        slice_order_reversed = bool(float(aff[2, 2]) > 0.0)
        slice_order_source = "affine"
    else:
        slice_order_reversed = False
        slice_order_source = "array_order_assumed"

    indices = range(n_z - 1, -1, -1) if slice_order_reversed else range(n_z)
    slices: list[ThicknessSlice] = []
    excluded: list[ExcludedSlice] = []
    for z in indices:
        try:
            sl = wall_thickness_slice(
                myo_b[z],
                lv_b[z],
                (dy, dx),
                min_myo_pixels=min_myo_pixels,
                slice_idx=z,
            )
            slices.append(sl)
        except OpenRingError as exc:
            excluded.append(ExcludedSlice(slice_idx=z, reason=exc.reason))

    return ThicknessVolume(
        slices=slices,
        excluded=excluded,
        spacing=(dz, dy, dx),
        slice_order_reversed=slice_order_reversed,
        slice_order_source=slice_order_source,
        affine_encodes_geometry=affine_geometric,
    )
