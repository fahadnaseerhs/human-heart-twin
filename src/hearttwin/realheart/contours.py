"""Smooth wall outlines from a short-axis mask, as functions of height and angle.

Slices run base to apex (index 0 is the base), rows run anterior to posterior and
columns run right to left, as ACDC stores them. Height 0 is the inner apex and 1 is the
base of the left ventricle. Angle 0 points at the middle of the right ventricle and
grows toward the anterior wall.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from scipy.ndimage import gaussian_filter, gaussian_filter1d, map_coordinates

RV, MYO, LV = 1, 2, 3
N_ANGLE = 72
N_HEIGHT = 25
ANGLES = np.arange(N_ANGLE) * 2 * np.pi / N_ANGLE


@dataclass(frozen=True)
class Contours:
    """Radii in mm on an (N_HEIGHT, N_ANGLE) grid around the left ventricle's centre line."""

    endo: np.ndarray
    epi: np.ndarray
    gap: np.ndarray  # right ventricle depth beyond the left ventricle's outer wall
    centre: np.ndarray  # (N_HEIGHT, 2): column and row position in mm
    z_apex: float  # mm above the first slice; negative toward the apex
    z_base: float
    rv_angle: float  # image angle, atan2(row, column), of the middle of the right ventricle

    @property
    def length(self) -> float:
        return self.z_base - self.z_apex


def _outer_radius(region: np.ndarray, centre_rc: np.ndarray, pixel: tuple[float, float], angles: np.ndarray):
    """Outermost half-level crossing of a softened region along each ray, in mm (0 when absent)."""
    soft = gaussian_filter(region.astype(float), 0.7)
    steps = np.arange(0, 110, 0.4)
    rows = centre_rc[0] + np.outer(np.sin(angles), steps) / pixel[0]
    cols = centre_rc[1] + np.outer(np.cos(angles), steps) / pixel[1]
    inside = map_coordinates(soft, [rows, cols], order=1, cval=0.0) > 0.5
    last = inside.shape[1] - 1 - np.argmax(inside[:, ::-1], axis=1)
    return np.where(inside.any(1), steps[last] + 0.2, 0.0)


def _low_pass(r: np.ndarray, order: int) -> np.ndarray:
    spectrum = np.fft.rfft(r, axis=-1)
    spectrum[..., order + 1 :] = 0
    return np.fft.irfft(spectrum, r.shape[-1], axis=-1)


def rv_direction(mask: np.ndarray, spacing: tuple[float, float, float]) -> float:
    """Image angle from the left ventricle's centre to the right ventricle, over slices holding both."""
    total = np.zeros(2)
    for s in mask:
        if (s == LV).sum() > 20 and (s == RV).sum() > 20:
            d = np.argwhere(s == RV).mean(0) - np.argwhere(s == LV).mean(0)
            total += d * np.array(spacing[1:]) * (s == RV).sum()
    if not total.any():
        raise ValueError("No slice shows both ventricles, so the heart cannot be oriented")
    return float(np.arctan2(total[0], total[1]))


def contours(mask: np.ndarray, spacing: tuple[float, float, float], rv_angle: float | None = None) -> Contours:
    dz, dy, dx = spacing
    area = np.array([(s == LV).sum() for s in mask], float)
    keep = np.flatnonzero(area >= 8)
    if len(keep) < 3:
        raise ValueError(f"The left ventricle is outlined on {len(keep)} slices; at least 3 are needed")
    top, bottom = keep[0], keep[-1]
    # A small end slice means the chamber stops part-way through it.
    part = float(np.clip(area[top] / max(area[top + 1], 1), 0.05, 1))
    z_base = -top * dz + dz * (part - 0.5)
    drop = max(area[bottom - 1] - area[bottom], area[bottom] * 0.35)
    z_apex = -bottom * dz - dz * float(np.clip(area[bottom] / drop, 0.15, 1.0))

    angle0 = rv_direction(mask, spacing) if rv_angle is None else rv_angle
    # Seen from the apex, a growing image angle turns from the right ventricle toward the front wall.
    image_angles = angle0 + ANGLES
    centres, endo, epi, free = [], [], [], []
    for k in keep:
        c = np.argwhere(mask[k] == LV).mean(0)
        centres.append([c[1] * dx, c[0] * dy])
        ri = _low_pass(_outer_radius(mask[k] == LV, c, (dy, dx), image_angles), 6)
        ro = _low_pass(_outer_radius(np.isin(mask[k], (LV, MYO)), c, (dy, dx), image_angles), 6)
        endo.append(np.maximum(ri, 1.0))
        epi.append(np.maximum(ro, ri + 2.0))
        free.append(_outer_radius(mask[k] == RV, c, (dy, dx), image_angles))
    endo, epi, free, centres = map(np.array, (endo, epi, free, centres))
    z = -keep * dz
    # Breath-hold shifts move single slices sideways; a gentle bend is all the centre line may have.
    centre_fit = [np.polyfit(z, centres[:, i], min(2, len(keep) - 2)) for i in range(2)]

    height = np.linspace(0, 1, N_HEIGHT)
    zq = z_apex + height * (z_base - z_apex)
    zs, order = np.r_[z_apex, z[::-1]], slice(None, None, -1)

    def spread(values: np.ndarray, at_apex: float, squared: bool) -> np.ndarray:
        v = values[order] ** 2 if squared else values[order]
        first = np.full((1, N_ANGLE), at_apex)
        v = np.concatenate([first, v])
        out = np.stack([np.interp(zq, zs, v[:, a]) for a in range(N_ANGLE)], 1)
        return np.sqrt(np.maximum(out, 0)) if squared else out

    gap = np.maximum(np.where(free > 0, free - epi, 0), 0)
    wall = gaussian_filter1d(spread(epi - endo, float((epi - endo)[-1].mean()), False), 0.8, axis=0, mode="nearest")
    inner = spread(endo, 0.0, True)
    depth = gaussian_filter(spread(gap, 0.0, False), (1.0, 1.2), mode=("nearest", "wrap"))
    centre = np.stack([np.polyval(f, zq) for f in centre_fit], 1)
    return Contours(inner, inner + wall, depth, centre, float(z_apex), float(z_base), float(angle0))
