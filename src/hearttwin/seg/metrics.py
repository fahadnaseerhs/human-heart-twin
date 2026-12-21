"""Segmentation metrics (M2-T2 S2-12, spec `Algorithms/Losses and Segmentation Metrics`).

Dice is computed on the **whole 3D volume of one patient at one phase**, never
averaged over slices. A slice-wise mean flatters a model: an apical slice with
twelve foreground pixels counts as much as a mid-ventricular slice with two
thousand, and a model that misses the apex entirely barely loses any score.
"""

from __future__ import annotations

import numpy as np

STRUCTURES: dict[str, int] = {"RV": 1, "MYO": 2, "LV": 3}


def dice_score(pred: np.ndarray, target: np.ndarray, label: int) -> float:
    """Dice for one structure over a whole 3D volume.

    Returns NaN when the structure is absent from both masks: there is nothing
    to agree or disagree about, and scoring it as 1.0 would inflate the mean.
    """
    p = np.asarray(pred) == label
    t = np.asarray(target) == label
    denominator = int(p.sum()) + int(t.sum())
    if denominator == 0:
        return float("nan")
    return 2.0 * float(np.logical_and(p, t).sum()) / denominator


def dice_per_structure(pred: np.ndarray, target: np.ndarray) -> dict[str, float]:
    return {name: dice_score(pred, target, value) for name, value in STRUCTURES.items()}


def patient_dice(
    pred_ed: np.ndarray,
    gt_ed: np.ndarray,
    pred_es: np.ndarray,
    gt_es: np.ndarray,
) -> dict[str, float]:
    """Dice for one patient: three structures at each of the two phases.

    Keys are like `LV_ED`, `RV_ES`, plus `mean` over the six.
    """
    out: dict[str, float] = {}
    for phase, (pred, gt) in (("ED", (pred_ed, gt_ed)), ("ES", (pred_es, gt_es))):
        for name, value in STRUCTURES.items():
            out[f"{name}_{phase}"] = dice_score(pred, gt, value)
    values = [v for v in out.values() if np.isfinite(v)]
    out["mean"] = float(np.mean(values)) if values else float("nan")
    return out


def summarise_dice(rows: list[dict[str, float]]) -> dict[str, float]:
    """Mean over patients of each column, ignoring NaNs.

    `LV` is the mean of `LV_ED` and `LV_ES`, which is the number the M2-T2
    acceptance criterion is stated in.
    """
    if not rows:
        return {}
    keys = [k for k in rows[0] if k != "pid"]
    summary: dict[str, float] = {}
    for key in keys:
        values = [float(r[key]) for r in rows if np.isfinite(r.get(key, np.nan))]
        summary[key] = float(np.mean(values)) if values else float("nan")
    for name in STRUCTURES:
        phases = [summary.get(f"{name}_ED", np.nan), summary.get(f"{name}_ES", np.nan)]
        finite = [v for v in phases if np.isfinite(v)]
        summary[name] = float(np.mean(finite)) if finite else float("nan")
    return summary


def soft_dice_from_logits(logits, targets, include_background: bool = False) -> float:
    """Training-time Dice of the hard prediction, for the overfit check (S2-15).

    This is the number the overfit check is judged on, so it must be the same
    kind of Dice as the validation metric: argmax first, then compare.
    """
    import torch

    with torch.no_grad():
        pred = torch.argmax(logits, dim=1).cpu().numpy()
        target = targets.squeeze(1).cpu().numpy() if targets.ndim == 4 else targets.cpu().numpy()
        labels = list(STRUCTURES.values()) if not include_background else [0, *STRUCTURES.values()]
        scores = [dice_score(pred, target, label) for label in labels]
        finite = [s for s in scores if np.isfinite(s)]
        return float(np.mean(finite)) if finite else float("nan")
