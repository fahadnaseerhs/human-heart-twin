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


def sphere(radius_mm: float, shape=(40, 96, 96), spacing=SPACING, centre=None, supersample: int = 1) -> np.ndarray:
    """Binary mask (Z, H, W) of a sphere. Known volume = 4/3 pi r^3.

    `supersample=1` (the default) includes a voxel when its **centre** is inside
    the sphere. That is the usual rasterisation, but on 10 mm slices a 30 mm
    sphere is only 6 slices tall and centre sampling loses about 3% of the
    volume, and whether it loses or gains depends on where the centre falls
    between two slices. The phantom's "known answer" is then only good to a few
    percent, which is not good enough to test a volume formula against.

    `supersample=n` splits each voxel into n^3 sub-points and includes the voxel
    when at least half of them are inside, i.e. majority occupancy. That
    converges on the analytic volume (within about 0.5% at n = 5 for a 30 mm
    sphere on this grid), so a disagreement is the formula's fault, not the
    phantom's.
    """
    dz, dy, dx = spacing
    cz, cy, cx = centre or tuple(s / 2 for s in shape)
    if supersample <= 1:
        z, y, x = _grid(shape)
        d2 = ((z - cz) * dz) ** 2 + ((y - cy) * dy) ** 2 + ((x - cx) * dx) ** 2
        return (d2 <= radius_mm**2).astype(np.uint8)

    n = int(supersample)
    # Sub-point offsets at the centres of n equal parts of a voxel, in voxel units.
    sub = (np.arange(n) + 0.5) / n - 0.5
    nz, ny, nx = shape
    yy = (np.arange(ny) - cy)[:, None] + sub[None, :]  # (ny, n)
    xx = (np.arange(nx) - cx)[:, None] + sub[None, :]  # (nx, n)
    y2 = ((yy * dy) ** 2)[:, None, :, None]  # (ny, 1, n, 1)
    x2 = ((xx * dx) ** 2)[None, :, None, :]  # (1, nx, 1, n)
    plane_r2 = y2 + x2  # (ny, nx, n, n) distance^2 from the axis, per sub-point
    out = np.zeros(shape, dtype=np.uint8)
    threshold = n**3 / 2.0
    for k in range(nz):
        z_sub = ((k - cz) + sub) * dz  # (n,)
        remaining = radius_mm**2 - (z_sub**2)  # (n,)
        inside = plane_r2[:, :, None, :, :] <= remaining[None, None, :, None, None]
        out[k] = (inside.sum(axis=(2, 3, 4)) >= threshold).astype(np.uint8)
    return out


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


def sphere_volume_ml(radius_mm: float) -> float:
    """Analytic volume of a sphere in mL."""
    return 4.0 / 3.0 * np.pi * radius_mm**3 / 1000.0


def ellipsoid_volume_ml(radii_mm) -> float:
    """Analytic volume of an ellipsoid in mL. radii_mm is (rz, ry, rx)."""
    rz, ry, rx = radii_mm
    return 4.0 / 3.0 * np.pi * rz * ry * rx / 1000.0


def labelled_heart(
    lv_radius_mm: float = 25.0,
    wall_mm: float = 10.0,
    rv_radius_mm: float = 28.0,
    shape=(40, 128, 128),
    spacing=SPACING,
) -> np.ndarray:
    """A fake heart with the ACDC labels: 1 = RV, 2 = MYO, 3 = LV.

    LV cavity is a sphere; the myocardium is the shell around it; the RV is a
    second sphere placed beside the LV so that the two never overlap.

    Known volumes: LV = 4/3 pi r^3, MYO = 4/3 pi ((r+wall)^3 - r^3),
    RV = 4/3 pi R^3 (each up to voxelisation error).
    """
    dz, dy, dx = spacing
    cz, cy, cx = (s / 2 for s in shape)
    z, y, x = _grid(shape)
    pz, py, px = (z - cz) * dz, (y - cy) * dy, (x - cx) * dx

    r_lv = np.sqrt(pz**2 + py**2 + px**2)
    lv = r_lv <= lv_radius_mm
    myo = (r_lv > lv_radius_mm) & (r_lv <= lv_radius_mm + wall_mm)

    # Place the RV centre far enough away that its sphere cannot touch the LV shell.
    offset_mm = lv_radius_mm + wall_mm + rv_radius_mm + 2 * dx
    r_rv = np.sqrt(pz**2 + py**2 + (px - offset_mm) ** 2)
    rv = r_rv <= rv_radius_mm

    mask = np.zeros(shape, dtype=np.uint8)
    mask[rv] = 1
    mask[myo] = 2
    mask[lv] = 3
    return mask


def mask_with_exact_volumes(volumes_ml: dict[int, float], spacing=SPACING, shape=(40, 96, 96)) -> np.ndarray:
    """A mask whose label volumes are exact, for testing arithmetic rather than geometry.

    Fills `round(volume_ml * 1000 / voxel_volume)` voxels per label in raster
    order, so `label_volume_ml` returns the requested volume to within one
    voxel. Shapes are meaningless here on purpose: use `labelled_heart` when the
    geometry matters.
    """
    per_voxel_mm3 = voxel_volume_mm3(spacing)
    flat = np.zeros(int(np.prod(shape)), dtype=np.uint8)
    cursor = 0
    for label, volume_ml in volumes_ml.items():
        n = int(round(volume_ml * 1000.0 / per_voxel_mm3))
        if cursor + n > flat.size:
            raise ValueError(f"shape {shape} too small for {volume_ml} mL at spacing {spacing}")
        flat[cursor : cursor + n] = label
        cursor += n
    return flat.reshape(shape)
