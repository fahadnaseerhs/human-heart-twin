"""Synthetic hearts with known answers (M0-T4 S0-27).

All phantoms use anisotropic spacing (dz=10 mm, dy=dx=1.5 mm) so that a code path that
mixes up axes or spacing fails the known-answer checks.
"""

from __future__ import annotations

import numpy as np

SPACING = (10.0, 1.5, 1.5)  # (dz, dy, dx) in mm, matches the Volume contract


def _grid(shape):
    z, y, x = np.indices(shape, dtype=np.float64)
    return z, y, x


def sphere(radius_mm: float, shape=(40, 96, 96), spacing=SPACING, centre=None) -> np.ndarray:
    """Binary mask (Z, H, W) of a sphere. Known volume = 4/3 pi r^3."""
    dz, dy, dx = spacing
    cz, cy, cx = centre or tuple(s / 2 for s in shape)
    z, y, x = _grid(shape)
    d2 = ((z - cz) * dz) ** 2 + ((y - cy) * dy) ** 2 + ((x - cx) * dx) ** 2
    return (d2 <= radius_mm**2).astype(np.uint8)


def ellipsoid_shell(outer_mm, inner_mm, shape=(40, 96, 96), spacing=SPACING) -> np.ndarray:
    """Hollow ellipsoid mask: outer and inner radii are (rz, ry, rx) tuples in mm.

    Known myocardial volume = V(outer) - V(inner) = 4/3 pi prod(outer) - 4/3 pi prod(inner).
    """
    dz, dy, dx = spacing
    cz, cy, cx = (s / 2 for s in shape)
    z, y, x = _grid(shape)
    pz, py, px = ((z - cz) * dz), ((y - cy) * dy), ((x - cx) * dx)

    def inside(radii):
        rz, ry, rx = radii
        return (pz / rz) ** 2 + (py / ry) ** 2 + (px / rx) ** 2 <= 1.0

    return (inside(outer_mm) & ~inside(inner_mm)).astype(np.uint8)


def concentric_ring(r_in_mm: float, thickness_mm: float, shape=(1, 128, 128), spacing=SPACING) -> np.ndarray:
    """Single-slice ring. Known wall thickness = thickness_mm (radial, in-plane)."""
    dz, dy, dx = spacing
    cy, cx = (s / 2 for s in shape[1:])
    _, y, x = _grid(shape)
    r = np.sqrt(((y - cy) * dy) ** 2 + ((x - cx) * dx) ** 2)
    return ((r >= r_in_mm) & (r <= r_in_mm + thickness_mm)).astype(np.uint8)


def voxel_volume_mm3(spacing=SPACING) -> float:
    dz, dy, dx = spacing
    return dz * dy * dx
