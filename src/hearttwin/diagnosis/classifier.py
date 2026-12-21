"""Nested-CV classifier training, calibration, entropy, and explanations (M6-T3 to T5).

Outer folds match ``splits/acdc_v1.json`` exactly so every patient's UI
prediction comes strictly from an out-of-fold classifier that never saw that
patient. Preprocessing (median imputation + standard scaling) sits inside the
scikit-learn ``Pipeline`` so it is refitted inside every fold.
"""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import ExtraTreesClassifier, RandomForestClassifier
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, confusion_matrix, f1_score, log_loss
from sklearn.model_selection import GridSearchCV, StratifiedKFold
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

from hearttwin.diagnosis.features import FEATURE_COLUMNS, FEATURE_LABELS
from hearttwin.diagnosis.rules import CLASSES, classify_rules
from hearttwin.seg.dataset import load_splits

REPO = Path(__file__).resolve().parents[3]
LOG_N_CLASSES = math.log(len(CLASSES))


def normalized_entropy(probs: np.ndarray) -> float:
    """Shannon entropy normalized to ``[0, 1]`` for a probability vector."""
    p = np.clip(np.asarray(probs, dtype=np.float64), 1e-12, 1.0)
    p = p / p.sum()
    return float(-np.sum(p * np.log(p)) / LOG_N_CLASSES)


def _candidate_specs() -> dict[str, tuple[Pipeline, dict[str, list[Any]]]]:
    return {
        "logreg": (
            Pipeline(
                [
                    ("impute", SimpleImputer(strategy="median")),
                    ("scale", StandardScaler()),
                    ("clf", LogisticRegression(max_iter=2000, class_weight="balanced", random_state=0)),
                ]
            ),
            {"clf__C": [0.1, 0.3, 1.0, 3.0, 10.0]},
        ),
        "rf": (
            Pipeline(
                [
                    ("impute", SimpleImputer(strategy="median")),
                    ("scale", StandardScaler()),
                    ("clf", RandomForestClassifier(n_estimators=300, class_weight="balanced", random_state=0)),
                ]
            ),
            {"clf__max_depth": [3, 5, None], "clf__min_samples_leaf": [1, 2, 4]},
        ),
        "extratrees": (
            Pipeline(
                [
                    ("impute", SimpleImputer(strategy="median")),
                    ("scale", StandardScaler()),
                    ("clf", ExtraTreesClassifier(n_estimators=300, class_weight="balanced", random_state=0)),
                ]
            ),
            {"clf__max_depth": [4, 8, None], "clf__min_samples_leaf": [1, 2]},
        ),
    }


def _explain_patient(
    pipe: Pipeline,
    x_row: np.ndarray,
    feature_names: tuple[str, ...],
    class_idx: int,
    *,
    top_k: int = 6,
) -> list[dict[str, Any]]:
    """Per-patient top feature attributions for the predicted class."""
    imputer = pipe.named_steps["impute"]
    scaler = pipe.named_steps["scale"]
    clf = pipe.named_steps["clf"]
    x_imp = imputer.transform(x_row.reshape(1, -1))
    x_std = scaler.transform(x_imp)[0]

    if hasattr(clf, "coef_"):
        contribs = clf.coef_[class_idx] * x_std
    elif hasattr(clf, "feature_importances_"):
        contribs = clf.feature_importances_ * np.sign(x_std) * np.minimum(np.abs(x_std), 3.0)
    else:
        contribs = np.zeros_like(x_std)

    order = np.argsort(-np.abs(contribs))[:top_k]
    out: list[dict[str, Any]] = []
    for idx in order:
        fname = feature_names[int(idx)]
        raw_val = float(x_row[int(idx)])
        out.append(
            {
                "feature": fname,
                "label": FEATURE_LABELS.get(fname, fname),
                "value": None if not np.isfinite(raw_val) else round(raw_val, 3),
                "z_score": round(float(x_std[int(idx)]), 3),
                "contribution": round(float(contribs[int(idx)]), 4),
            }
        )
    return out


def _align_proba(raw_proba: np.ndarray, model_classes: np.ndarray) -> np.ndarray:
    aligned = np.zeros((raw_proba.shape[0], len(CLASSES)), dtype=np.float64)
    for col, cls_name in enumerate(model_classes):
        target_idx = CLASSES.index(str(cls_name))
        aligned[:, target_idx] = raw_proba[:, col]
    row_sums = aligned.sum(axis=1, keepdims=True)
    aligned = np.where(row_sums > 0, aligned / row_sums, 1.0 / len(CLASSES))
    return aligned


def train_and_evaluate_nested_cv(
    df: pd.DataFrame,
    *,
    feature_columns: tuple[str, ...] = FEATURE_COLUMNS,
    splits: dict[str, Any] | None = None,
    entropy_threshold: float = 0.65,
    max_prob_threshold: float = 0.50,
    seed: int = 0,
) -> dict[str, Any]:
    """Run outer 5-fold CV (aligned with ``splits/acdc_v1.json``) with inner tuning.

    Compares ``logreg``, ``rf``, and ``extratrees`` by out-of-fold log-loss
    (M6-Q02), plus the transparent rules baseline.
    """
    spec = splits or load_splits()
    work = df.copy().reset_index(drop=True)
    if "group" not in work.columns or work["group"].isna().any():
        raise ValueError("Feature table must contain a non-null 'group' target column")

    X = work[list(feature_columns)].to_numpy(dtype=np.float64)
    y = work["group"].astype(str).to_numpy()
    pids = work["pid"].astype(str).to_numpy()
    pid_to_idx = {pid: i for i, pid in enumerate(pids)}

    # Build outer fold index assignments matching splits/acdc_v1.json
    fold_assignments: list[tuple[np.ndarray, np.ndarray]] = []
    for f in spec["folds"]:
        tr_idx = np.array([pid_to_idx[p] for p in f["train"] if p in pid_to_idx], dtype=int)
        va_idx = np.array([pid_to_idx[p] for p in f["val"] if p in pid_to_idx], dtype=int)
        if len(va_idx) > 0 and len(tr_idx) > 0:
            fold_assignments.append((tr_idx, va_idx))

    if not fold_assignments:
        raise ValueError("No valid outer folds found when aligning feature table with splits")

    # Rules baseline
    rules_preds = [classify_rules(work.iloc[i].to_dict()) for i in range(len(work))]
    rules_acc = float(accuracy_score(y, [r["predicted_class"] for r in rules_preds]))
    rules_f1 = float(f1_score(y, [r["predicted_class"] for r in rules_preds], labels=list(CLASSES), average="macro"))

    candidates = _candidate_specs()
    model_results: dict[str, dict[str, Any]] = {}
    oof_probs_by_model: dict[str, np.ndarray] = {}
    oof_attributions_by_model: dict[str, dict[str, list[dict[str, Any]]]] = {}

    for name, (pipe, grid) in candidates.items():
        oof_probs = np.zeros((len(work), len(CLASSES)), dtype=np.float64)
        covered = np.zeros(len(work), dtype=bool)
        attrs: dict[str, list[dict[str, Any]]] = {}
        best_params_per_fold: list[dict[str, Any]] = []

        for tr_idx, va_idx in fold_assignments:
            inner = StratifiedKFold(n_splits=4, shuffle=True, random_state=seed)
            search = GridSearchCV(
                pipe,
                grid,
                scoring="neg_log_loss",
                cv=inner,
                n_jobs=1,
            )
            search.fit(X[tr_idx], y[tr_idx])
            best_est: Pipeline = search.best_estimator_
            best_params_per_fold.append(dict(search.best_params_))
            raw_p = best_est.predict_proba(X[va_idx])
            aligned_p = _align_proba(raw_p, best_est.classes_)
            oof_probs[va_idx] = aligned_p
            covered[va_idx] = True

            for local_i, global_i in enumerate(va_idx):
                top_cls_idx = int(np.argmax(aligned_p[local_i]))
                # Find index inside best_est.classes_ matching CLASSES[top_cls_idx]
                est_cls_idx = int(np.where(best_est.classes_ == CLASSES[top_cls_idx])[0][0])
                attrs[pids[global_i]] = _explain_patient(
                    best_est, X[global_i], feature_columns, est_cls_idx, top_k=6
                )

        if not covered.all():
            missing = pids[~covered].tolist()
            raise ValueError(f"OOF predictions did not cover patients: {missing[:5]}")

        preds = [CLASSES[int(np.argmax(oof_probs[i]))] for i in range(len(work))]
        sorted_labels = sorted(CLASSES)
        reorder = [CLASSES.index(lbl) for lbl in sorted_labels]
        ll = float(log_loss(y, oof_probs[:, reorder], labels=sorted_labels))
        acc = float(accuracy_score(y, preds))
        mf1 = float(f1_score(y, preds, labels=list(CLASSES), average="macro"))
        cm = confusion_matrix(y, preds, labels=list(CLASSES)).tolist()

        model_results[name] = {
            "log_loss": round(ll, 4),
            "accuracy": round(acc, 4),
            "correct": int(sum(p == t for p, t in zip(preds, y, strict=True))),
            "n_patients": int(len(work)),
            "macro_f1": round(mf1, 4),
            "confusion_matrix": cm,
            "best_params_per_fold": best_params_per_fold,
        }
        oof_probs_by_model[name] = oof_probs
        oof_attributions_by_model[name] = attrs

    # Select winning model strictly by lowest nested-CV log-loss (M6-Q02)
    best_model_name = min(model_results, key=lambda n: model_results[n]["log_loss"])
    winner_probs = oof_probs_by_model[best_model_name]
    winner_attrs = oof_attributions_by_model[best_model_name]

    # Build per-patient OOF diagnosis cards
    per_patient: dict[str, dict[str, Any]] = {}
    for i, pid in enumerate(pids):
        p_vec = winner_probs[i]
        top_idx = int(np.argmax(p_vec))
        ent = normalized_entropy(p_vec)
        max_p = float(p_vec[top_idx])
        per_patient[pid] = {
            "model_name": best_model_name,
            "probabilities": {c: round(float(p_vec[j]), 4) for j, c in enumerate(CLASSES)},
            "top_class": CLASSES[top_idx],
            "top_probability": round(max_p, 4),
            "entropy_norm": round(ent, 4),
            "low_confidence": bool(ent > entropy_threshold or max_p < max_prob_threshold),
            "true_group": str(y[i]),
            "rules": rules_preds[i],
            "top_attributions": winner_attrs[pid],
        }

    # Fit final full-data pipeline on all 100 training patients for future unseen inference
    win_pipe, win_grid = _candidate_specs()[best_model_name]
    final_search = GridSearchCV(
        win_pipe,
        win_grid,
        scoring="neg_log_loss",
        cv=StratifiedKFold(n_splits=5, shuffle=True, random_state=seed),
        n_jobs=1,
    )
    final_search.fit(X, y)

    return {
        "best_model_name": best_model_name,
        "classes": list(CLASSES),
        "feature_columns": list(feature_columns),
        "rules_baseline": {
            "accuracy": round(rules_acc, 4),
            "correct": int(sum(r["predicted_class"] == t for r, t in zip(rules_preds, y, strict=True))),
            "n_patients": int(len(work)),
            "macro_f1": round(rules_f1, 4),
        },
        "models": model_results,
        "per_patient_oof": per_patient,
        "final_estimator": final_search.best_estimator_,
        "final_best_params": dict(final_search.best_params_),
    }


def save_diagnosis_artifacts(
    result: dict[str, Any],
    *,
    source: str,
    model_path: Path | None = None,
    report_path: Path | None = None,
) -> tuple[Path, Path]:
    """Persist fitted model artifact and nested-CV JSON summary (without raw estimator)."""
    mpath = model_path or (REPO / "outputs" / "models" / "m6_diagnosis_oof.joblib")
    rpath = report_path or (REPO / "reports" / "tables" / "m6_nested_cv.json")
    mpath.parent.mkdir(parents=True, exist_ok=True)
    rpath.parent.mkdir(parents=True, exist_ok=True)

    artifact = {
        "source": source,
        "best_model_name": result["best_model_name"],
        "classes": result["classes"],
        "feature_columns": result["feature_columns"],
        "final_estimator": result["final_estimator"],
        "final_best_params": result["final_best_params"],
        "per_patient_oof": result["per_patient_oof"],
    }
    joblib.dump(artifact, mpath)

    report = {k: v for k, v in result.items() if k != "final_estimator"}
    report["source"] = source
    rpath.write_text(json.dumps(report, indent=2), encoding="utf-8")
    return mpath, rpath
