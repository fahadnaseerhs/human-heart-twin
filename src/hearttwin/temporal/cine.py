"""Cine MRI segmentation and dynamic volume-curve analysis (M3).

Reuses M2's exact preprocessing/inference pipeline (`hearttwin.seg.infer`) and
M1's exact voxel-counting volume helper (`hearttwin.metrics.volumes`).
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np
import torch

from hearttwin.metrics.volumes import LABELS, label_volume_ml, validate_spacing
from hearttwin.seg.infer import load_checkpoint, predict_probabilities, probabilities_to_native
from hearttwin.seg.preprocess import normalise_volume, resample_inplane


def _select_frame_indices(
    n_frames: int,
    frame_stride: int = 1,
    *,
    required: tuple[int, ...] = (),
) -> list[int]:
    if n_frames <= 0:
        raise ValueError(f"n_frames must be positive, got {n_frames}")
    stride = max(1, int(frame_stride))
    chosen = set(range(0, n_frames, stride))
    for idx in required:
        if 0 <= idx < n_frames:
            chosen.add(int(idx))
    return sorted(chosen)


def segment_cine(
    cine_4d: np.ndarray,
    spacing: tuple[float, float, float],
    checkpoint: str | Path,
    *,
    device: str = "cpu",
    frame_stride: int = 1,
    required_frames: tuple[int, ...] = (),
    target_spacing: float | None = None,
    batch_size: int = 8,
) -> tuple[np.ndarray, list[int]]:
    """Segment frames of a 4D cine MRI `(T, Z, H, W)` on the native scanner grid.

    Returns ``(masks_4d, frame_indices)`` where ``masks_4d`` has shape
    ``(len(frame_indices), Z, H, W)`` and dtype ``uint8`` with labels ``{0, 1, 2, 3}``.
    """
    arr = np.asarray(cine_4d, dtype=np.float32)
    if arr.ndim != 4:
        raise ValueError(f"cine_4d must have shape (T, Z, H, W), got {arr.shape}")
    orig_spacing = validate_spacing(spacing)
    n_frames, z, h, w = arr.shape
    frame_indices = _select_frame_indices(n_frames, frame_stride, required=required_frames)

    dev = torch.device(device)
    model, state = load_checkpoint(checkpoint, dev)
    ts = float(target_spacing if target_spacing is not None else state.get("target_spacing", 1.5))
    prep_spacing = (orig_spacing[0], ts, ts)

    masks = np.empty((len(frame_indices), z, h, w), dtype=np.uint8)
    for out_i, t in enumerate(frame_indices):
        vol = arr[t]
        resampled, _, _ = resample_inplane(vol, None, orig_spacing, target=ts)
        normed = normalise_volume(resampled)
        probs = predict_probabilities(model, normed, device=dev, batch_size=batch_size)
        probs_native = probabilities_to_native(probs, prep_spacing, orig_spacing, (z, h, w))
        masks[out_i] = np.argmax(probs_native, axis=1).astype(np.uint8)
    return masks, frame_indices


def volume_curves(
    masks_4d: np.ndarray,
    spacing: tuple[float, float, float],
    *,
    frame_indices: list[int] | None = None,
    info_ed: int | None = None,
    info_es: int | None = None,
    step_warn_pct: float = 25.0,
) -> dict[str, Any]:
    """Compute LV, RV, and MYO volume curves and cardiac-cycle rates from 4D masks.

    Rates are reported in ``EDV / cardiac cycle`` (dimensionless normalized rate,
    since ACDC headers carry no frame duration in seconds).
    """
    arr = np.asarray(masks_4d)
    if arr.ndim != 4:
        raise ValueError(f"masks_4d must have shape (N, Z, H, W), got {arr.shape}")
    n = arr.shape[0]
    if n == 0:
        raise ValueError("masks_4d is empty")
    sp = validate_spacing(spacing)
    indices = list(frame_indices) if frame_indices is not None else list(range(n))
    if len(indices) != n:
        raise ValueError(f"frame_indices length {len(indices)} does not match masks_4d length {n}")

    v_lv = [float(label_volume_ml(arr[i], sp, LABELS["LV"])) for i in range(n)]
    v_rv = [float(label_volume_ml(arr[i], sp, LABELS["RV"])) for i in range(n)]
    v_myo = [float(label_volume_ml(arr[i], sp, LABELS["MYO"])) for i in range(n)]

    lv_arr = np.asarray(v_lv, dtype=np.float64)
    myo_arr = np.asarray(v_myo, dtype=np.float64)
    det_ed_i = int(np.argmax(lv_arr))
    det_es_i = int(np.argmin(lv_arr))
    edv = float(lv_arr[det_ed_i])
    esv = float(lv_arr[det_es_i])

    # Cyclic finite differences normalized by EDV per full cardiac cycle
    if n >= 2 and edv > 0.0:
        # Step size in normalized cycle fraction (handle uneven strides gracefully)
        n_total = max(indices) + 1 if indices else n
        if n_total < n:
            n_total = n
        dv_dt: list[float] = []
        step_pcts: list[float] = []
        for i in range(n):
            j = (i + 1) % n
            df = (indices[j] - indices[i]) % n_total
            if df <= 0:
                df = 1
            dt_frac = df / float(n_total)
            dv = lv_arr[j] - lv_arr[i]
            dv_dt.append(float((dv / dt_frac) / edv))
            step_pcts.append(float(abs(dv) / edv * 100.0))
        peak_ejection_rate = float(max(0.0, -min(dv_dt)))
        peak_filling_rate = float(max(0.0, max(dv_dt)))
        max_lv_step_pct = float(max(step_pcts))
    else:
        peak_ejection_rate = 0.0
        peak_filling_rate = 0.0
        max_lv_step_pct = 0.0

    myo_mean = float(np.mean(myo_arr))
    myo_cv = float(np.std(myo_arr) / myo_mean * 100.0) if myo_mean > 0 else 0.0

    qc_flags: list[str] = []
    if max_lv_step_pct > step_warn_pct:
        qc_flags.append(f"HIGH_FRAME_STEP ({max_lv_step_pct:.1f}% of EDV)")
    if myo_cv > 15.0:
        qc_flags.append(f"MYO_VOLUME_DRIFT (CV={myo_cv:.1f}%)")
    if edv <= 0.0 or esv >= edv:
        qc_flags.append("DEGENERATE_LV_CURVE")
    if info_ed is not None and abs(indices[det_ed_i] - info_ed) > 2:
        qc_flags.append(f"ED_SHIFT (detected={indices[det_ed_i]}, info={info_ed})")
    if info_es is not None and abs(indices[det_es_i] - info_es) > 2:
        qc_flags.append(f"ES_SHIFT (detected={indices[det_es_i]}, info={info_es})")

    return {
        "frame_indices": indices,
        "v_lv_ml": v_lv,
        "v_rv_ml": v_rv,
        "v_myo_ml": v_myo,
        "detected_ed_idx": det_ed_i,
        "detected_es_idx": det_es_i,
        "detected_ed_frame": indices[det_ed_i],
        "detected_es_frame": indices[det_es_i],
        "info_ed_frame": info_ed,
        "info_es_frame": info_es,
        "lv_edv_ml": edv,
        "lv_esv_ml": esv,
        "lv_ef_pct": float((edv - esv) / edv * 100.0) if edv > 0 else 0.0,
        "peak_ejection_rate_edv_per_cycle": peak_ejection_rate,
        "peak_filling_rate_edv_per_cycle": peak_filling_rate,
        "rate_unit": "EDV/cycle",
        "max_lv_step_pct": max_lv_step_pct,
        "myo_volume_cv_pct": myo_cv,
        "qc_flags": qc_flags,
    }
