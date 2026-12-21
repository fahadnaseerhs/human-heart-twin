"""Evaluation on the PTB-XL test fold (S12-13 to S12-17, AC-1 to AC-4).

This runs on the **laptop**, not on Colab, and that is a deliberate choice.
Inference over ~2,000 test records takes a couple of minutes on a CPU, so the
one irreversible act in the whole project — opening fold 10 — happens on the
machine that holds the vault, where it can be written into the Test-Set Access
Log in the same breath. Nothing about the test fold is ever read inside a
notebook.

What comes out:

* **macro and per-label AUC with bootstrap 95% CIs**, for both models, in one
  table (AC-1);
* **MI specifically**: AUC, and sensitivity and specificity at an operating
  point chosen on the *validation* fold (AC-2, S12-14);
* **calibration**: reliability curve and Brier score (S12-15);
* **the difference between the two models**, bootstrapped on paired samples —
  which is the result C09 asked for.

The bootstrap resamples **patients**, not records. A patient with three
records would otherwise be counted three times in the resample and the interval
would come out too narrow.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Sequence

import numpy as np

#: Bootstrap replicates. 2,000 is enough for a 95% interval to be stable to
#: about a thousandth of an AUC point.
N_BOOTSTRAP: int = 2000


@dataclass
class Predictions:
    """One model's probabilities on one split, with the keys needed to bootstrap."""

    name: str
    probabilities: np.ndarray  # (n, n_labels)
    targets: np.ndarray        # (n, n_labels)
    patient_ids: np.ndarray    # (n,)
    labels: list[str]
    run_id: str = "unknown"
    checkpoint: str = ""

    def column(self, label: str) -> tuple[np.ndarray, np.ndarray]:
        index = self.labels.index(label)
        return self.probabilities[:, index], self.targets[:, index]


# ----------------------------------------------------------------- scoring --


def _auc(scores: np.ndarray, truth: np.ndarray) -> float:
    from sklearn.metrics import roc_auc_score

    if truth.min() == truth.max():
        return float("nan")
    return float(roc_auc_score(truth, scores))


def _patient_resample(patient_ids: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    """Row indices of one bootstrap replicate, resampling patients with replacement."""
    unique = np.unique(patient_ids)
    drawn = rng.choice(unique, size=len(unique), replace=True)
    by_patient: dict[Any, np.ndarray] = {}
    for pid in unique:
        by_patient[pid] = np.flatnonzero(patient_ids == pid)
    return np.concatenate([by_patient[pid] for pid in drawn])


def bootstrap_ci(
    statistic,
    patient_ids: np.ndarray,
    n: int = N_BOOTSTRAP,
    seed: int = 0,
    alpha: float = 0.05,
) -> tuple[float, float, float]:
    """Percentile CI for a statistic computed over row indices. Returns (lo, hi, se)."""
    rng = np.random.default_rng(seed)
    values: list[float] = []
    for _ in range(n):
        rows = _patient_resample(patient_ids, rng)
        value = statistic(rows)
        if np.isfinite(value):
            values.append(value)
    if not values:
        return float("nan"), float("nan"), float("nan")
    array = np.asarray(values)
    lo, hi = np.quantile(array, [alpha / 2, 1 - alpha / 2])
    return float(lo), float(hi), float(array.std(ddof=1))


def auc_table(predictions: Predictions, n_bootstrap: int = N_BOOTSTRAP, seed: int = 0) -> dict[str, Any]:
    """Per-label and macro AUC, each with a patient-level bootstrap 95% CI (AC-1)."""
    rows: dict[str, Any] = {"model": predictions.name, "run_id": predictions.run_id}
    macro_indices: list[int] = []
    for index, name in enumerate(predictions.labels):
        scores = predictions.probabilities[:, index]
        truth = predictions.targets[:, index]
        point = _auc(scores, truth)
        if not np.isfinite(point):
            rows[name] = {"auc": None, "ci": None, "n_positive": int(truth.sum())}
            continue
        lo, hi, se = bootstrap_ci(
            lambda r, s=scores, t=truth: _auc(s[r], t[r]),
            predictions.patient_ids,
            n_bootstrap,
            seed + index,
        )
        rows[name] = {
            "auc": point,
            "ci": [lo, hi],
            "se": se,
            "n_positive": int(truth.sum()),
            "prevalence": float(truth.mean()),
        }
        macro_indices.append(index)

    def macro(rows_index: np.ndarray) -> float:
        values = [
            _auc(predictions.probabilities[rows_index, i], predictions.targets[rows_index, i])
            for i in macro_indices
        ]
        values = [v for v in values if np.isfinite(v)]
        return float(np.mean(values)) if values else float("nan")

    point = macro(np.arange(len(predictions.targets)))
    lo, hi, se = bootstrap_ci(macro, predictions.patient_ids, n_bootstrap, seed + 999)
    rows["macro"] = {"auc": point, "ci": [lo, hi], "se": se, "n_labels": len(macro_indices)}
    rows["n_records"] = int(len(predictions.targets))
    rows["n_patients"] = int(len(np.unique(predictions.patient_ids)))
    return rows


# -------------------------------------------------------- operating point --


def parse_thresholds(items: Sequence[str] | None) -> tuple[dict[str, float], float | None]:
    """``["control=0.404", "0.5"]`` -> ``({"control": 0.404}, 0.5)``.

    Each model needs its own operating point, because the models' probability scales differ: on
    PTB-XL fold 9 the Youden points were 0.404, 0.299 and 0.137, so a single number would compare
    three models at three different places on their ROC curves (2026-12-11).
    """
    per_model: dict[str, float] = {}
    shared: float | None = None
    for item in items or []:
        name, sep, value = str(item).partition("=")
        try:
            per_model[name] = float(value) if sep else per_model.get(name, 0.0)
            if not sep:
                del per_model[name]
                shared = float(name)
        except ValueError as problem:
            raise SystemExit(f"--threshold {item!r} is not a number or NAME=NUMBER: {problem}") from problem
    return per_model, shared


def choose_threshold(scores: np.ndarray, truth: np.ndarray, criterion: str = "youden") -> float:
    """Pick an operating point **on the validation fold** (S12-14).

    'youden' maximises sensitivity + specificity - 1. A threshold chosen on the
    test fold would be a second fit to the test data; this function exists so
    that the choice has a place to happen that is not there.
    """
    from sklearn.metrics import roc_curve

    if truth.min() == truth.max():
        return 0.5
    fpr, tpr, thresholds = roc_curve(truth, scores)
    if criterion == "youden":
        best = int(np.argmax(tpr - fpr))
    elif criterion == "sens90":
        viable = np.flatnonzero(tpr >= 0.90)
        best = int(viable[0]) if len(viable) else int(np.argmax(tpr - fpr))
    else:
        raise ValueError(f"unknown criterion {criterion!r}")
    return float(thresholds[best])


def operating_point(
    predictions: Predictions,
    label: str,
    threshold: float,
    n_bootstrap: int = N_BOOTSTRAP,
    seed: int = 0,
) -> dict[str, Any]:
    """Sensitivity, specificity, PPV and NPV at `threshold`, with CIs (S12-14)."""
    scores, truth = predictions.column(label)
    flagged = scores >= threshold

    def rates(rows: np.ndarray) -> tuple[float, float, float, float]:
        t, f = truth[rows], flagged[rows]
        tp = float(np.sum(f & (t > 0)))
        fp = float(np.sum(f & (t == 0)))
        fn = float(np.sum(~f & (t > 0)))
        tn = float(np.sum(~f & (t == 0)))
        sens = tp / max(tp + fn, 1e-9)
        spec = tn / max(tn + fp, 1e-9)
        ppv = tp / max(tp + fp, 1e-9)
        npv = tn / max(tn + fn, 1e-9)
        return sens, spec, ppv, npv

    whole = np.arange(len(truth))
    sens, spec, ppv, npv = rates(whole)
    out: dict[str, Any] = {
        "label": label,
        "threshold": float(threshold),
        "sensitivity": sens,
        "specificity": spec,
        "ppv": ppv,
        "npv": npv,
        "n_positive": int(truth.sum()),
    }
    for position, name in enumerate(("sensitivity", "specificity", "ppv", "npv")):
        lo, hi, _ = bootstrap_ci(
            lambda r, p=position: rates(r)[p], predictions.patient_ids, n_bootstrap, seed + position
        )
        out[f"{name}_ci"] = [lo, hi]
    return out


# ------------------------------------------------------------ calibration --


def calibration(predictions: Predictions, label: str, bins: int = 10) -> dict[str, Any]:
    """Reliability curve and Brier score for one label (S12-15)."""
    from sklearn.metrics import brier_score_loss

    scores, truth = predictions.column(label)
    edges = np.linspace(0.0, 1.0, bins + 1)
    which = np.clip(np.digitize(scores, edges[1:-1]), 0, bins - 1)
    curve = []
    for b in range(bins):
        rows = np.flatnonzero(which == b)
        if not len(rows):
            continue
        curve.append({
            "bin": b,
            "predicted": float(scores[rows].mean()),
            "observed": float(truth[rows].mean()),
            "n": int(len(rows)),
        })
    return {
        "label": label,
        "brier": float(brier_score_loss(truth, scores)),
        "curve": curve,
    }


# ------------------------------------------------- the difference (C09) ----


def paired_difference(
    control: Predictions,
    pretrained: Predictions,
    label: str | None = None,
    n_bootstrap: int = N_BOOTSTRAP,
    seed: int = 0,
) -> dict[str, Any]:
    """Δ AUC (pretrained − control) with a paired patient-level bootstrap CI.

    This is the sentence C09 commissioned: *"Pretraining on N extra ECGs changed
    MI AUC by Δ, 95% CI [a, b]."* The resample is paired — the same rows go to
    both models in every replicate — so the interval measures the difference
    rather than the sum of two independent noises.
    """
    if not np.array_equal(control.targets, pretrained.targets):
        raise SystemExit("the two models were scored on different rows; re-run both on the same test fold")
    labels = [label] if label else control.labels

    def delta(rows: np.ndarray, name: str) -> float:
        index = control.labels.index(name)
        a = _auc(pretrained.probabilities[rows, index], pretrained.targets[rows, index])
        b = _auc(control.probabilities[rows, index], control.targets[rows, index])
        return a - b

    out: dict[str, Any] = {"control_run": control.run_id, "pretrained_run": pretrained.run_id}
    whole = np.arange(len(control.targets))
    for name in labels:
        point = delta(whole, name)
        lo, hi, se = bootstrap_ci(
            lambda r, n=name: delta(r, n), control.patient_ids, n_bootstrap, seed + hash(name) % 1000
        )
        if not np.isfinite(point):
            out[name] = {"delta_auc": None, "ci": None, "favours": "not scorable (one class only)"}
            continue
        out[name] = {
            "delta_auc": point,
            "ci": [lo, hi],
            "se": se,
            "favours": "pretrained" if lo > 0 else ("control" if hi < 0 else "neither (CI spans 0)"),
        }
    return out


# ----------------------------------------------------------------- runner --


def resolve_checkpoint(path: str | Path) -> Path:
    """Return the checkpoint a run's own summary names as its model.

    Point at a **run folder** and the file comes from `summary.json`'s ``model_file``; point at a
    **file** and it is used as given, with a warning if the summary names a different one.

    Which file is the model depends on the selection rule, and the rule changed (C10,
    2026-12-11). A fixed-budget run's model is `last.pt`; a run selected by early stopping that
    was *reinterpreted* afterwards has its model in `best.pt`, because `last.pt` still holds the
    final epoch. Rather than infer that, every run records it, and
    `hearttwin ecg reselect` writes it for runs that finished before the field existed.
    """
    import json

    path = Path(path)
    folder = path if path.is_dir() else path.parent
    summary_path = folder / "summary.json"
    named: str | None = None
    if summary_path.exists():
        try:
            named = json.loads(summary_path.read_text(encoding="utf-8")).get("model_file")
        except ValueError:
            named = None

    if path.is_dir():
        if not named:
            raise SystemExit(
                f"{path}/summary.json does not record `model_file`, so which checkpoint is the "
                "model is not written down. Run `hearttwin ecg reselect --run <folder>` to apply "
                "the selection rule and record it, or name the .pt file explicitly."
            )
        resolved = folder / named
        if not resolved.exists():
            raise SystemExit(f"{resolved} does not exist, though summary.json names it as the model")
        return resolved

    if named and path.name != named:
        print(
            f"warning: you named {path.name}, but {folder.name}/summary.json records the model as "
            f"{named}. Scoring {path.name} as asked; pass the folder to use the recorded one."
        )
    return path


def score_checkpoint(
    checkpoint: str | Path,
    shards: str | Path,
    role: str = "test",
    split_path: str | Path | None = None,
    device: str | None = None,
    batch_size: int = 64,
    name: str | None = None,
) -> Predictions:
    """Run one checkpoint over one role of a shard set. Returns its predictions.

    Opening ``role='test'`` is the irreversible act. The CLI refuses it without
    ``--confirm-test-access``, exactly as `hearttwin metrics --split test` does.
    """
    import torch

    from hearttwin.ecg.dataset import EcgShardDataset, positions_for_role
    from hearttwin.ecg.model import build_model, resolve_device
    from hearttwin.ecg.shards import ShardReader
    from hearttwin.ecg.train import predict

    device_resolved = resolve_device(device)
    checkpoint = resolve_checkpoint(checkpoint)
    state = torch.load(checkpoint, map_location="cpu", weights_only=False)
    model = build_model(state.get("model_cfg") or {"target": state.get("target", "ptbxl5")})
    model.load_state_dict(state["model_state"])
    model = model.to(device_resolved)

    reader = ShardReader(shards)
    assignment = None
    if split_path is not None:
        from hearttwin.ecg.splits import read_split

        split = read_split(split_path)
        assignment = split["ptbxl" if reader.meta.source == "ptbxl" else "code15"]["roles"]
    positions = positions_for_role(reader, role, assignment)
    if not positions:
        raise SystemExit(f"no records with role {role!r} in {shards}")

    dataset = EcgShardDataset(reader=reader, positions=positions, train=False)
    from torch.utils.data import DataLoader

    loader = DataLoader(dataset, batch_size=batch_size, shuffle=False, num_workers=0)
    probabilities, targets = predict(model, loader, device_resolved, amp=False)
    patient_ids = np.asarray(reader.index.iloc[positions]["patient_id"], dtype=np.int64)
    return Predictions(
        name=name or state.get("kind", "model"),
        probabilities=probabilities,
        targets=targets,
        patient_ids=patient_ids,
        labels=list(state.get("labels") or reader.meta.labels),
        run_id=str(state.get("run_id", "unknown")),
        checkpoint=str(checkpoint),
    )


def markdown_table(tables: Sequence[dict[str, Any]], labels: Sequence[str]) -> str:
    """AC-1's one table: a row per model, a column per label, CIs in the cell."""
    header = "| model | " + " | ".join(labels) + " | macro |"
    rule = "|---" * (len(labels) + 2) + "|"
    lines = [header, rule]
    for table in tables:
        cells = []
        for name in labels:
            entry = table.get(name) or {}
            if entry.get("auc") is None:
                cells.append("n/a")
            else:
                lo, hi = entry["ci"]
                cells.append(f"{entry['auc']:.3f} [{lo:.3f}-{hi:.3f}]")
        macro = table["macro"]
        lo, hi = macro["ci"]
        cells.append(f"**{macro['auc']:.3f}** [{lo:.3f}-{hi:.3f}]")
        lines.append(f"| {table['model']} | " + " | ".join(cells) + " |")
    return "\n".join(lines)


def write_report(path: str | Path, payload: dict[str, Any]) -> Path:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, indent=2, default=float), encoding="utf-8")
    return path
