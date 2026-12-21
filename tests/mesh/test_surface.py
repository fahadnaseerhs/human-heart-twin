"""Phantom tests for M4 3D mesh extraction and GLB export."""

from __future__ import annotations

from pathlib import Path

import numpy as np

from hearttwin.mesh.surface import compute_heart_center_mm, export_cine_glb_sequence, export_scene_glb, mask_to_meshes
from hearttwin.metrics.volumes import LABELS


def _nested_sphere_mask(shape: tuple[int, int, int] = (24, 32, 32)) -> np.ndarray:
    z, y, x = np.ogrid[: shape[0], : shape[1], : shape[2]]
    cz, cy, cx = shape[0] / 2.0, shape[1] / 2.0, shape[2] / 2.0
    dist = np.sqrt((z - cz) ** 2 + (y - cy) ** 2 + (x - cx) ** 2)
    mask = np.zeros(shape, dtype=np.uint8)
    mask[dist <= 6.0] = LABELS["LV"]
    mask[(dist > 6.0) & (dist <= 9.0)] = LABELS["MYO"]
    # Offset RV crescent
    dist_rv = np.sqrt((z - cz) ** 2 + (y - cy) ** 2 + (x - (cx + 10.0)) ** 2)
    mask[(dist_rv <= 5.0) & (mask == 0)] = LABELS["RV"]
    return mask


def test_mask_to_meshes_builds_all_structures_and_exports_glb(tmp_path: Path):
    mask = _nested_sphere_mask()
    spacing = (2.0, 1.5, 1.5)
    center = compute_heart_center_mm(mask, spacing)
    meshes = mask_to_meshes(mask, spacing, center_mm=center, smooth_iters=2)

    assert set(meshes.keys()) == {"RV", "MYO", "LV"}
    for _name, mesh in meshes.items():
        assert len(mesh.vertices) > 0
        assert len(mesh.faces) > 0
        assert abs(mesh.volume) > 0.0

    glb_path = export_scene_glb(meshes, tmp_path / "heart.glb")
    assert glb_path.is_file()
    raw = glb_path.read_bytes()
    assert raw[:4] == b"glTF"
    assert len(raw) > 1000


def test_export_cine_glb_sequence_with_problem_area(tmp_path: Path):
    m0 = _nested_sphere_mask()
    seq = np.stack([m0, m0], axis=0)
    zscores = {seg: (-2.5 if seg == 3 else 1.5) for seg in range(1, 17)}
    out = export_cine_glb_sequence(
        seq,
        (2.0, 1.5, 1.5),
        tmp_path,
        ed_index=0,
        smooth_iters=1,
        myo_zscores_thickness=zscores,
        myo_zscores_thickening=zscores,
    )
    assert out["frames"] == ["frame_00.glb", "frame_01.glb"]
    assert (tmp_path / "frame_00.glb").is_file()
    assert (tmp_path / "problem_area_thickness.glb").is_file()
    assert (tmp_path / "problem_area_thickening.glb").is_file()
