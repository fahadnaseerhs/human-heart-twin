"""Real Twin 3D surface extraction and GLB export (M4).

Extracts smooth marching-cubes meshes for LV (3), MYO (2), and RV (1) in
physical millimetre coordinates, anchors all cine frames to a common ED
centroid, optionally colours myocardium vertices by AHA-16 segment z-score
(diverging blue–white–red), and exports `.glb` scenes for three.js (M8).
"""

from __future__ import annotations

from collections.abc import Mapping
from pathlib import Path
from typing import Any

import numpy as np
import trimesh
from skimage.measure import marching_cubes

from hearttwin.metrics.volumes import LABELS, validate_spacing

#: Default anatomical RGBA colors (0-255). MYO is translucent so LV is visible inside.
STRUCTURE_COLORS: dict[str, tuple[int, int, int, int]] = {
    "LV": (220, 53, 69, 255),
    "RV": (59, 130, 246, 255),
    "MYO": (244, 162, 97, 155),
}


def _zscore_to_rgba(z: float, vmin: float = -3.0, vmax: float = 3.0) -> np.ndarray:
    """Map z-score to a diverging blue–light-gray–red RGBA color (uint8)."""
    if not np.isfinite(z):
        return np.array([180, 185, 195, 225], dtype=np.uint8)
    t = float(np.clip((z - vmin) / (vmax - vmin), 0.0, 1.0))
    if t < 0.5:
        u = t * 2.0
        rgb = (1.0 - u) * np.array([45, 125, 246]) + u * np.array([235, 238, 242])
    else:
        u = (t - 0.5) * 2.0
        rgb = (1.0 - u) * np.array([235, 238, 242]) + u * np.array([230, 57, 70])
    return np.array([int(round(rgb[0])), int(round(rgb[1])), int(round(rgb[2])), 235], dtype=np.uint8)


def compute_heart_center_mm(mask_3d: np.ndarray, spacing: tuple[float, float, float]) -> np.ndarray:
    """Centroid of MYO+LV voxels in physical mm (used to anchor cine sequences)."""
    sp = np.asarray(validate_spacing(spacing), dtype=np.float64)
    arr = np.asarray(mask_3d)
    coords = np.argwhere((arr == LABELS["MYO"]) | (arr == LABELS["LV"]))
    if coords.size == 0:
        coords = np.argwhere(arr > 0)
    if coords.size == 0:
        return np.array(arr.shape, dtype=np.float64) * sp / 2.0
    return coords.mean(axis=0) * sp


def _color_myo_by_aha_zscores(
    verts_mm: np.ndarray,
    center_mm: np.ndarray,
    mask_3d: np.ndarray,
    spacing: tuple[float, float, float],
    myo_segment_zscores: Mapping[int, float],
) -> np.ndarray:
    """Assign per-vertex AHA-16 z-score colors to the myocardium mesh.

    Uses the LV centroid per slice and the RV centroid for anterior/septal
    reference orientation (matching M5's AHA bull's-eye convention).
    """
    sp = np.asarray(spacing, dtype=np.float64)
    arr = np.asarray(mask_3d)
    # Restore uncentered physical mm coordinates
    v_phys = verts_mm + center_mm

    lv_pts = np.argwhere(arr == LABELS["LV"])
    if lv_pts.size == 0:
        lv_pts = np.argwhere(arr == LABELS["MYO"])
    lv_center_xy = (lv_pts[:, 1:].mean(axis=0) * sp[1:]) if lv_pts.size else center_mm[1:]

    rv_pts = np.argwhere(arr == LABELS["RV"])
    if rv_pts.size:
        rv_vec = (rv_pts[:, 1:].mean(axis=0) * sp[1:]) - lv_center_xy
        rv_angle = float(np.arctan2(rv_vec[0], rv_vec[1]))
    else:
        rv_angle = np.pi

    z_vals = v_phys[:, 0]
    z_min, z_max = float(z_vals.min()), float(z_vals.max())
    z_span = max(z_max - z_min, 1e-6)

    # Compute relative angle in [0, 2*pi) around LV center
    dy = v_phys[:, 1] - lv_center_xy[0]
    dx = v_phys[:, 2] - lv_center_xy[1]
    theta = (np.arctan2(dy, dx) - rv_angle) % (2.0 * np.pi)

    colors = np.empty((len(v_phys), 4), dtype=np.uint8)
    for i in range(len(v_phys)):
        # Thirds along long axis: basal (0..1/3 -> 1..6), mid (1/3..2/3 -> 7..12), apical (2/3..1 -> 13..16)
        frac = (z_vals[i] - z_min) / z_span
        if frac < 1.0 / 3.0:
            seg = 1 + int(np.floor(theta[i] / (2.0 * np.pi) * 6.0)) % 6
        elif frac < 2.0 / 3.0:
            seg = 7 + int(np.floor(theta[i] / (2.0 * np.pi) * 6.0)) % 6
        else:
            seg = 13 + int(np.floor(theta[i] / (2.0 * np.pi) * 4.0)) % 4
        colors[i] = _zscore_to_rgba(float(myo_segment_zscores.get(seg, float("nan"))))
    return colors


def mask_to_meshes(
    mask_3d: np.ndarray,
    spacing: tuple[float, float, float],
    *,
    center_mm: np.ndarray | None = None,
    smooth_iters: int = 6,
    myo_segment_zscores: Mapping[int, float] | None = None,
) -> dict[str, trimesh.Trimesh]:
    """Convert one 3D label mask ``(Z, H, W)`` into centered, smoothed meshes."""
    sp = validate_spacing(spacing)
    arr = np.asarray(mask_3d)
    if arr.ndim != 3:
        raise ValueError(f"mask_3d must be 3D (Z, H, W), got {arr.shape}")
    center = compute_heart_center_mm(arr, sp) if center_mm is None else np.asarray(center_mm, dtype=np.float64)

    meshes: dict[str, trimesh.Trimesh] = {}
    for name, label in (("RV", LABELS["RV"]), ("MYO", LABELS["MYO"]), ("LV", LABELS["LV"])):
        binary = (arr == label).astype(np.uint8)
        if int(binary.sum()) < 8:
            continue
        # Pad by 1 voxel so meshes close cleanly at apical/basal image borders
        padded = np.pad(binary, pad_width=1, mode="constant", constant_values=0)
        verts, faces, _, _ = marching_cubes(padded, level=0.5, spacing=sp)
        # Undo the 1-voxel pad offset, then center around anchor centroid
        verts = verts - np.asarray(sp, dtype=np.float64) - center
        mesh = trimesh.Trimesh(vertices=verts, faces=faces, process=True)
        if smooth_iters > 0 and len(mesh.vertices) > 0 and len(mesh.faces) > 0:
            try:
                trimesh.smoothing.filter_taubin(mesh, iterations=smooth_iters)
            except Exception:
                trimesh.smoothing.filter_laplacian(mesh, lamb=0.25, iterations=max(2, smooth_iters // 2))
        if name == "MYO" and myo_segment_zscores is not None:
            vcols = _color_myo_by_aha_zscores(mesh.vertices, center, arr, sp, myo_segment_zscores)
            mesh.visual = trimesh.visual.ColorVisuals(mesh=mesh, vertex_colors=vcols)
        else:
            rgba = np.array(STRUCTURE_COLORS[name], dtype=np.uint8)
            vcols = np.tile(rgba, (len(mesh.vertices), 1))
            mesh.visual = trimesh.visual.ColorVisuals(mesh=mesh, vertex_colors=vcols)
        meshes[name] = mesh
    return meshes


def export_scene_glb(meshes: Mapping[str, trimesh.Trimesh], out_path: str | Path) -> Path:
    """Export named meshes (LV, MYO, RV) as a single binary glTF (`.glb`) scene."""
    path = Path(out_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    scene = trimesh.Scene()
    for name, mesh in meshes.items():
        scene.add_geometry(mesh, node_name=name, geom_name=name)
    data = scene.export(file_type="glb")
    if isinstance(data, bytes):
        path.write_bytes(data)
    return path


def export_cine_glb_sequence(
    masks_4d: np.ndarray,
    spacing: tuple[float, float, float],
    out_dir: str | Path,
    *,
    ed_index: int = 0,
    smooth_iters: int = 6,
    myo_zscores_thickness: Mapping[int, float] | None = None,
    myo_zscores_thickening: Mapping[int, float] | None = None,
) -> dict[str, Any]:
    """Export a beating-heart sequence of `.glb` frames plus optional problem-area meshes."""
    arr = np.asarray(masks_4d)
    if arr.ndim != 4:
        raise ValueError(f"masks_4d must be 4D (N, Z, H, W), got {arr.shape}")
    sp = validate_spacing(spacing)
    directory = Path(out_dir)
    directory.mkdir(parents=True, exist_ok=True)

    anchor_idx = int(np.clip(ed_index, 0, arr.shape[0] - 1))
    center_mm = compute_heart_center_mm(arr[anchor_idx], sp)

    frame_paths: list[str] = []
    for i in range(arr.shape[0]):
        meshes = mask_to_meshes(arr[i], sp, center_mm=center_mm, smooth_iters=smooth_iters)
        fpath = directory / f"frame_{i:02d}.glb"
        export_scene_glb(meshes, fpath)
        frame_paths.append(fpath.name)

    problem_glbs: dict[str, str] = {}
    if myo_zscores_thickness is not None:
        m_th = mask_to_meshes(
            arr[anchor_idx], sp, center_mm=center_mm, smooth_iters=smooth_iters,
            myo_segment_zscores=myo_zscores_thickness,
        )
        # Hide LV/RV slightly? Keep them inside so user can toggle layers
        p = directory / "problem_area_thickness.glb"
        export_scene_glb(m_th, p)
        problem_glbs["thickness"] = p.name

    if myo_zscores_thickening is not None:
        m_tk = mask_to_meshes(
            arr[anchor_idx], sp, center_mm=center_mm, smooth_iters=smooth_iters,
            myo_segment_zscores=myo_zscores_thickening,
        )
        p = directory / "problem_area_thickening.glb"
        export_scene_glb(m_tk, p)
        problem_glbs["thickening"] = p.name

    return {
        "frames": frame_paths,
        "problem_area_glbs": problem_glbs,
        "center_mm": [float(x) for x in center_mm],
    }
