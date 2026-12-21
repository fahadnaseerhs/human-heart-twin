"""M2-T2 S2-12: the Dice metric, per patient and per structure."""

from __future__ import annotations

import numpy as np
import pytest

from hearttwin.seg.metrics import dice_per_structure, dice_score, patient_dice, summarise_dice


def test_identical_masks_score_one():
    mask = np.zeros((4, 16, 16), dtype=np.uint8)
    mask[1:3, 4:12, 4:12] = 3
    assert dice_score(mask, mask, 3) == pytest.approx(1.0)


def test_disjoint_masks_score_zero():
    a = np.zeros((4, 16, 16), dtype=np.uint8)
    b = np.zeros((4, 16, 16), dtype=np.uint8)
    a[0, :8, :8] = 3
    b[0, 8:, 8:] = 3
    assert dice_score(a, b, 3) == 0.0


def test_half_overlap_scores_two_thirds():
    """|A| = |B| = 100, overlap 50 -> 2*50 / 200 = 0.5."""
    a = np.zeros((1, 20, 20), dtype=np.uint8)
    b = np.zeros((1, 20, 20), dtype=np.uint8)
    a[0, 0:10, 0:10] = 3  # 100 px
    b[0, 5:15, 0:10] = 3  # 100 px, 50 shared
    assert dice_score(a, b, 3) == pytest.approx(0.5)


def test_absent_from_both_is_nan_not_one():
    """Scoring an absent structure as perfect would inflate every mean."""
    empty = np.zeros((4, 8, 8), dtype=np.uint8)
    assert np.isnan(dice_score(empty, empty, 1))


def test_predicted_but_absent_in_truth_is_zero():
    pred = np.zeros((4, 8, 8), dtype=np.uint8)
    pred[0, :4, :4] = 1
    assert dice_score(pred, np.zeros((4, 8, 8), dtype=np.uint8), 1) == 0.0


def test_dice_is_per_label_not_per_foreground():
    """A model that calls every RV pixel LV must score 0 on both, not 1 on 'foreground'."""
    truth = np.zeros((1, 10, 10), dtype=np.uint8)
    truth[0, :5, :] = 1
    swapped = np.zeros((1, 10, 10), dtype=np.uint8)
    swapped[0, :5, :] = 3
    assert dice_score(swapped, truth, 1) == 0.0
    assert dice_score(swapped, truth, 3) == 0.0


def test_dice_per_structure_covers_rv_myo_lv():
    mask = np.zeros((2, 12, 12), dtype=np.uint8)
    mask[0, 0:4, :] = 1
    mask[0, 4:8, :] = 2
    mask[0, 8:12, :] = 3
    scores = dice_per_structure(mask, mask)
    assert set(scores) == {"RV", "MYO", "LV"}
    assert all(v == pytest.approx(1.0) for v in scores.values())


def test_patient_dice_keys_and_mean():
    mask = np.zeros((2, 12, 12), dtype=np.uint8)
    mask[0, 0:4, :] = 1
    mask[0, 4:8, :] = 2
    mask[0, 8:12, :] = 3
    row = patient_dice(mask, mask, mask, mask)
    assert set(row) == {"RV_ED", "MYO_ED", "LV_ED", "RV_ES", "MYO_ES", "LV_ES", "mean"}
    assert row["mean"] == pytest.approx(1.0)


def test_summarise_dice_averages_over_patients_and_phases():
    rows = [
        {"pid": "a", "LV_ED": 0.9, "LV_ES": 0.8, "RV_ED": 0.8, "RV_ES": 0.7, "MYO_ED": 0.85, "MYO_ES": 0.8,
         "mean": 0.81},
        {"pid": "b", "LV_ED": 0.95, "LV_ES": 0.85, "RV_ED": 0.9, "RV_ES": 0.75, "MYO_ED": 0.9, "MYO_ES": 0.85,
         "mean": 0.87},
    ]
    summary = summarise_dice(rows)
    assert summary["LV_ED"] == pytest.approx(0.925)
    assert summary["LV"] == pytest.approx((0.925 + 0.825) / 2)
    assert "pid" not in summary


def test_summarise_ignores_nan_patients():
    rows = [
        {"pid": "a", "RV_ED": float("nan"), "RV_ES": 0.8, "LV_ED": 0.9, "LV_ES": 0.9, "MYO_ED": 0.9,
         "MYO_ES": 0.9, "mean": 0.88},
        {"pid": "b", "RV_ED": 0.6, "RV_ES": 0.8, "LV_ED": 0.9, "LV_ES": 0.9, "MYO_ED": 0.9, "MYO_ES": 0.9,
         "mean": 0.83},
    ]
    assert summarise_dice(rows)["RV_ED"] == pytest.approx(0.6)


def test_summarise_of_nothing_is_empty():
    assert summarise_dice([]) == {}


def test_soft_dice_from_logits_matches_argmax_dice():
    import torch

    from hearttwin.seg.metrics import soft_dice_from_logits

    logits = torch.zeros(1, 4, 8, 8)
    logits[0, 3, :4, :] = 10.0  # predict LV on the top half
    logits[0, 0, 4:, :] = 10.0
    target = torch.zeros(1, 1, 8, 8, dtype=torch.long)
    target[0, 0, :4, :] = 3

    assert soft_dice_from_logits(logits, target) == pytest.approx(1.0)
