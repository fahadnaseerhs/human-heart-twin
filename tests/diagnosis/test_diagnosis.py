"""Unit tests for M6 diagnosis rules, entropy, and zero-leakage nested CV."""

from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from hearttwin.diagnosis.classifier import normalized_entropy, train_and_evaluate_nested_cv
from hearttwin.diagnosis.features import FEATURE_COLUMNS
from hearttwin.diagnosis.rules import CLASSES, classify_rules


def _make_synthetic_cohort(n_per_class: int = 10) -> tuple[pd.DataFrame, dict]:
    rng = np.random.default_rng(42)
    centers = {
        "NOR": {"lv_edvi": 72, "lv_esvi": 28, "lv_ef_pct": 61, "rv_edvi": 75, "rv_esvi": 32, "rv_ef_pct": 57,
                "lvmi": 55, "rv_lv_edv_ratio": 1.04, "myo_lv_edv_ratio": 0.72, "wt_ed_max": 9.5,
                "wt_ed_mean": 7.0, "wt_ed_std": 1.2, "thickening_mean": 55, "thickening_min": 32,
                "thickening_std": 10, "height_cm": 170, "weight_kg": 72, "bsa_m2": 1.84},
        "DCM": {"lv_edvi": 155, "lv_esvi": 115, "lv_ef_pct": 25, "rv_edvi": 88, "rv_esvi": 48, "rv_ef_pct": 45,
                "lvmi": 85, "rv_lv_edv_ratio": 0.58, "myo_lv_edv_ratio": 0.52, "wt_ed_max": 9.0,
                "wt_ed_mean": 5.8, "wt_ed_std": 1.3, "thickening_mean": 18, "thickening_min": 8,
                "thickening_std": 8, "height_cm": 172, "weight_kg": 78, "bsa_m2": 1.92},
        "HCM": {"lv_edvi": 68, "lv_esvi": 22, "lv_ef_pct": 68, "rv_edvi": 65, "rv_esvi": 26, "rv_ef_pct": 60,
                "lvmi": 112, "rv_lv_edv_ratio": 0.95, "myo_lv_edv_ratio": 1.55, "wt_ed_max": 19.5,
                "wt_ed_mean": 12.2, "wt_ed_std": 3.5, "thickening_mean": 48, "thickening_min": 18,
                "thickening_std": 15, "height_cm": 171, "weight_kg": 76, "bsa_m2": 1.89},
        "MINF": {"lv_edvi": 92, "lv_esvi": 56, "lv_ef_pct": 38, "rv_edvi": 72, "rv_esvi": 34, "rv_ef_pct": 53,
                 "lvmi": 66, "rv_lv_edv_ratio": 0.78, "myo_lv_edv_ratio": 0.68, "wt_ed_max": 10.5,
                 "wt_ed_mean": 6.8, "wt_ed_std": 2.1, "thickening_mean": 28, "thickening_min": 1,
                 "thickening_std": 26, "height_cm": 169, "weight_kg": 74, "bsa_m2": 1.86},
        "ARV": {"lv_edvi": 68, "lv_esvi": 30, "lv_ef_pct": 56, "rv_edvi": 135, "rv_esvi": 88, "rv_ef_pct": 34,
                "lvmi": 50, "rv_lv_edv_ratio": 1.98, "myo_lv_edv_ratio": 0.70, "wt_ed_max": 9.0,
                "wt_ed_mean": 6.4, "wt_ed_std": 1.1, "thickening_mean": 48, "thickening_min": 28,
                "thickening_std": 11, "height_cm": 173, "weight_kg": 75, "bsa_m2": 1.89},
    }
    rows = []
    idx = 1
    for cls in CLASSES:
        for _ in range(n_per_class):
            row = {"pid": f"patient{idx:03d}", "group": cls}
            for col in FEATURE_COLUMNS:
                mu = centers[cls][col]
                row[col] = float(mu + rng.normal(0.0, max(abs(mu) * 0.08, 0.2)))
            rows.append(row)
            idx += 1
    df = pd.DataFrame(rows)
    pids = df["pid"].tolist()
    # 5 stratified folds
    folds = []
    for f in range(5):
        val = [pids[i] for i in range(len(pids)) if (i % n_per_class) // 2 == f]
        tr = [p for p in pids if p not in val]
        folds.append({"train": tr, "val": val})
    return df, {"folds": folds}


def test_rules_baseline_identifies_clear_phenotypes():
    hcm = {"lv_edvi": 70, "lv_ef_pct": 66, "rv_edvi": 65, "rv_ef_pct": 58, "lvmi": 105,
           "rv_lv_edv_ratio": 0.9, "wt_ed_max": 18.5, "thickening_mean": 45, "thickening_min": 20,
           "thickening_std": 14}
    out = classify_rules(hcm)
    assert out["predicted_class"] == "HCM"
    assert any("15.0 mm" in r for r in out["reasons"])

    arv = {"lv_edvi": 68, "lv_ef_pct": 58, "rv_edvi": 132, "rv_ef_pct": 33, "lvmi": 48,
           "rv_lv_edv_ratio": 1.9, "wt_ed_max": 9.0, "thickening_mean": 50, "thickening_min": 30,
           "thickening_std": 10}
    assert classify_rules(arv)["predicted_class"] == "ARV"


def test_normalized_entropy_bounds():
    uniform = np.ones(len(CLASSES)) / len(CLASSES)
    certain = np.array([1.0, 0.0, 0.0, 0.0, 0.0])
    assert normalized_entropy(uniform) == pytest.approx(1.0, abs=1e-6)
    assert normalized_entropy(certain) == pytest.approx(0.0, abs=1e-4)


def test_nested_cv_covers_all_patients_and_outputs_attributions():
    df, splits = _make_synthetic_cohort(n_per_class=10)
    res = train_and_evaluate_nested_cv(df, splits=splits, seed=0)
    assert res["best_model_name"] in {"logreg", "rf", "extratrees"}
    assert len(res["per_patient_oof"]) == len(df)
    assert res["models"][res["best_model_name"]]["accuracy"] >= 0.85

    sample = next(iter(res["per_patient_oof"].values()))
    assert pytest.approx(sum(sample["probabilities"].values()), abs=1e-2) == 1.0
    assert 0.0 <= sample["entropy_norm"] <= 1.0
    assert isinstance(sample["low_confidence"], bool)
    assert len(sample["top_attributions"]) == 6
    assert "predicted_class" in sample["rules"]
