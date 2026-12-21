"""M1-T3: reference ranges and the normal / borderline / outside rule.

AC-1: LVEF 45% is "outside", 51.5% is "borderline", 60% is "normal".
Those are the sex-unknown values: men 51-76%, women 52-79%, so 51.5% sits
inside one range and outside the other.
"""

from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from hearttwin.metrics.reference import (
    CITATION,
    REFERENCE,
    acdc_nor_reference,
    classify,
    normalise_sex,
    range_for,
)


@pytest.mark.parametrize(
    "value,expected",
    [(45.0, "outside"), (51.5, "borderline"), (60.0, "normal")],
)
def test_ac1_lvef_classification_without_a_sex(value, expected):
    assert classify("lv_ef_pct", value).status == expected


def test_ac1_values_also_report_the_direction_and_the_rule_used():
    low = classify("lv_ef_pct", 45.0)
    assert low.direction == "below"
    assert low.sex_used == "unknown"
    assert (low.low, low.high) == (51.0, 79.0)  # the union of both ranges
    assert "union" in low.note


def test_borderline_only_exists_when_the_sex_is_unknown():
    """With a sex, the published range for that sex is used and there is no middle band."""
    assert classify("lv_ef_pct", 51.5, sex="male").status == "normal"
    assert classify("lv_ef_pct", 51.5, sex="female").status == "outside"


def test_high_side_of_the_range():
    assert classify("lv_edvi", 130.0).status == "outside"
    assert classify("lv_edvi", 130.0).direction == "above"
    assert classify("lv_edvi", 100.0).status == "borderline"  # inside male, above female
    assert classify("lv_edvi", 80.0).status == "normal"


def test_range_boundaries_are_inclusive():
    assert classify("lv_ef_pct", 51.0, sex="male").status == "normal"
    assert classify("lv_ef_pct", 76.0, sex="male").status == "normal"
    assert classify("lv_ef_pct", 50.9, sex="male").status == "outside"


def test_every_metric_has_both_sexes_and_a_unit():
    for metric, by_sex in REFERENCE.items():
        assert set(by_sex) == {"male", "female"}, metric
        for sex, rng in by_sex.items():
            assert rng.low < rng.high, (metric, sex)
            assert rng.unit


def test_range_for_unknown_sex_is_the_union():
    """lv_edvi: men 47-107, women 45-93 -> union 45-107."""
    union = range_for("lv_edvi", None)
    assert (union.low, union.high) == (45.0, 107.0)
    assert range_for("lv_edvi", "male").low == 47.0


def test_rv_ranges_are_wired_up():
    assert classify("rv_edvi", 60.0).status == "normal"
    assert classify("rv_ef_pct", 35.0).status == "outside"
    assert classify("rv_ef_pct", 44.0).status == "borderline"  # inside male (42-72), below female (46)


@pytest.mark.parametrize(
    "given,expected",
    [
        ("M", "male"),
        ("male", "male"),
        ("Female", "female"),
        ("f", "female"),
        (None, "unknown"),
        ("", "unknown"),
        ("unknown", "unknown"),
    ],
)
def test_normalise_sex(given, expected):
    assert normalise_sex(given) == expected


def test_an_unrecognised_sex_raises_rather_than_guessing():
    with pytest.raises(ValueError, match="not recognised"):
        normalise_sex("yes")


def test_unknown_metric_raises():
    with pytest.raises(KeyError, match="no published reference range"):
        classify("lv_sv_ml", 70.0)


def test_nan_is_outside_and_says_why():
    result = classify("lv_ef_pct", float("nan"))
    assert result.status == "outside"
    assert "NaN" in result.note


def test_citation_is_present():
    assert "Kawel-Bohm" in CITATION and "2020" in CITATION


def test_acdc_nor_reference_is_a_cohort_description_not_a_range():
    rng = np.random.default_rng(0)
    df = pd.DataFrame(
        {
            "group": ["NOR"] * 20 + ["DCM"] * 20,
            "lv_ef_pct": np.concatenate([rng.normal(62, 4, 20), rng.normal(25, 5, 20)]),
            "lv_edvi": np.concatenate([rng.normal(75, 10, 20), rng.normal(140, 20, 20)]),
            "lvmi": np.concatenate([rng.normal(55, 8, 20), rng.normal(90, 10, 20)]),
            "rv_edvi": np.concatenate([rng.normal(75, 10, 20), rng.normal(90, 15, 20)]),
            "rv_ef_pct": np.concatenate([rng.normal(55, 5, 20), rng.normal(35, 8, 20)]),
        }
    )
    ref = acdc_nor_reference(df)

    assert ref["n"] == 20
    assert "ACDC-normal reference" in ref["label"]
    assert "not a published reference range" in ref["caveat"]
    assert ref["metrics"]["lv_ef_pct"]["mean"] == pytest.approx(df[df.group == "NOR"].lv_ef_pct.mean())
    assert ref["metrics"]["lv_ef_pct"]["sd"] > 0
    assert ref["metrics"]["lv_edvi"]["unit"] == "mL/m2"
