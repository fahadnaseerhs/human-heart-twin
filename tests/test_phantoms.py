"""AC-2: phantom generators pass their own known-answer checks."""

import numpy as np
import pytest

from phantoms import SPACING, concentric_ring, ellipsoid_shell, sphere, voxel_volume_mm3


def test_sphere_volume_matches_analytic():
    r = 30.0
    mask = sphere(r)
    measured = mask.sum() * voxel_volume_mm3()
    analytic = 4.0 / 3.0 * np.pi * r**3
    assert measured == pytest.approx(analytic, rel=0.05)


def test_ellipsoid_shell_volume_matches_analytic():
    outer, inner = (30.0, 40.0, 40.0), (20.0, 28.0, 28.0)
    mask = ellipsoid_shell(outer, inner)
    measured = mask.sum() * voxel_volume_mm3()
    analytic = 4.0 / 3.0 * np.pi * (np.prod(outer) - np.prod(inner))
    assert measured == pytest.approx(analytic, rel=0.05)


def test_ring_thickness_matches_known_value():
    thickness = 9.0
    mask = concentric_ring(r_in_mm=30.0, thickness_mm=thickness)[0]
    cy, cx = (s / 2 for s in mask.shape)
    yy, xx = np.indices(mask.shape)
    r = np.sqrt(((yy - cy) * SPACING[1]) ** 2 + ((xx - cx) * SPACING[2]) ** 2)
    inner, outer = r[mask > 0].min(), r[mask > 0].max()
    assert outer - inner == pytest.approx(thickness, abs=2 * SPACING[1])


def test_spacing_is_anisotropic_in_z():
    # A sphere must be taller in voxels than in-plane: dz=10 mm vs 1.5 mm.
    mask = sphere(30.0)
    zs = np.where(mask.any(axis=(1, 2)))[0]
    ys = np.where(mask.any(axis=(0, 2)))[0]
    assert (ys.max() - ys.min()) > (zs.max() - zs.min())
