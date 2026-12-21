"""M6 — Diagnosis AI (features, rules baseline, nested-CV classifier)."""

from hearttwin.diagnosis.classifier import (
    normalized_entropy,
    save_diagnosis_artifacts,
    train_and_evaluate_nested_cv,
)
from hearttwin.diagnosis.features import FEATURE_COLUMNS, FEATURE_LABELS, build_feature_table
from hearttwin.diagnosis.rules import CLASSES, classify_rules

__all__ = [
    "CLASSES",
    "FEATURE_COLUMNS",
    "FEATURE_LABELS",
    "build_feature_table",
    "classify_rules",
    "normalized_entropy",
    "save_diagnosis_artifacts",
    "train_and_evaluate_nested_cv",
]
