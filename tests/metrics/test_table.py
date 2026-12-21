"""M1-T2: the cohort table, the LV/RV stroke-volume agreement and the class sanity check."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd
import pytest

import phantoms
from hearttwin.metrics.report import TABLE_COLUMNS, clinical_report
from hearttwin.metrics.table import (
    classwise_summary,
    ef_sanity_check,
    reports_to_dataframe,
    summary_markdown,
    sv_agreement,
)
from hearttwin.metrics.volumes import LABELS


@dataclass
class StubPatient:
    pid: str
    group: str
    mask_ed: np.ndarray
    mask_es: np.ndarray
    split: str = "train"
    spacing: tuple = phantoms.SPACING
    height_cm: float = 170.0
    weight_kg: float = 70.0


def make_report(pid: str, group: str, lv_edv: float, lv_esv: float, rv_edv: float, rv_esv: float):
    patient = StubPatient(
        pid=pid,
        group=group,
        mask_ed=phantoms.mask_with_exact_volumes(
            {LABELS["LV"]: lv_edv, LABELS["RV"]: rv_edv, LABELS["MYO"]: 100.0}
        ),
        mask_es=phantoms.mask_with_exact_volumes(
            {LABELS["LV"]: lv_esv, LABELS["RV"]: rv_esv, LABELS["MYO"]: 100.0}
        ),
    )
    return clinical_report(patient, source="expert")


@pytest.fixture
def cohort():
    """Two healthy-looking and two dilated-looking fake patients."""
    return [
        make_report("patient001", "NOR", 120.0, 48.0, 125.0, 52.0),  # EF 60.0
        make_report("patient002", "NOR", 110.0, 44.0, 115.0, 50.0),  # EF 60.0
        make_report("patient003", "DCM", 260.0, 200.0, 180.0, 140.0),  # EF 23.1
        make_report("patient004", "DCM", 240.0, 190.0, 170.0, 135.0),  # EF 20.8
    ]


def test_dataframe_columns_and_order(cohort):
    df = reports_to_dataframe(cohort)
    assert list(df.columns) == list(TABLE_COLUMNS)
    assert list(df["pid"]) == ["patient001", "patient002", "patient003", "patient004"]
    assert set(df["source"]) == {"expert"}


def test_empty_cohort_gives_an_empty_table_not_an_error():
    df = reports_to_dataframe([])
    assert df.empty
    assert list(df.columns) == list(TABLE_COLUMNS)


def test_sv_agreement_bias_and_limits(cohort):
    result = sv_agreement(reports_to_dataframe(cohort))
    assert result["n"] == 4
    assert np.isfinite(result["bias_ml"])
    assert result["loa_low_ml"] < result["bias_ml"] < result["loa_high_ml"]
    assert -1.0 <= result["pearson_r"] <= 1.0


def test_sv_agreement_flags_an_implausible_patient():
    """A patient whose LV moves 70 mL and RV 5 mL per beat is a segmentation failure."""
    cohort = [
        make_report(f"patient{i:03d}", "NOR", 120.0, 50.0, 125.0, 55.0) for i in range(1, 11)
    ]
    cohort.append(make_report("patient011", "NOR", 120.0, 50.0, 125.0, 120.0))
    result = sv_agreement(reports_to_dataframe(cohort))
    assert [o["pid"] for o in result["outliers"]] == ["patient011"]


def test_sv_agreement_on_an_empty_table():
    df = reports_to_dataframe([])
    assert sv_agreement(df)["n"] == 0


def test_classwise_summary_groups_and_orders(cohort):
    summary = classwise_summary(reports_to_dataframe(cohort))
    assert set(summary["group"]) == {"NOR", "DCM"}
    # NOR comes before DCM, the order of ACDC_GROUPS, not alphabetical
    assert list(summary["group"].unique()) == ["NOR", "DCM"]
    nor_ef = summary[(summary.group == "NOR") & (summary.metric == "lv_ef_pct")].iloc[0]
    assert nor_ef["n"] == 2
    assert nor_ef["mean"] == pytest.approx(60.0, abs=0.5)


def test_ef_sanity_check_passes_on_a_clean_cohort(cohort):
    sanity = ef_sanity_check(reports_to_dataframe(cohort))
    assert sanity["nor_n"] == 2
    assert sanity["dcm_n"] == 2
    assert sanity["nor_exceptions"] == []
    assert sanity["dcm_exceptions"] == []
    assert sanity["passed"] is True


def test_ef_sanity_check_lists_the_exception_rather_than_just_failing():
    """AC-1 wants the exceptions listed and explained, not a bare False."""
    cohort = [
        make_report("patient001", "NOR", 120.0, 70.0, 125.0, 75.0),  # EF 41.7, too low for NOR
        make_report("patient002", "DCM", 120.0, 48.0, 125.0, 52.0),  # EF 60.0, too high for DCM
    ]
    sanity = ef_sanity_check(reports_to_dataframe(cohort))
    assert [e["pid"] for e in sanity["nor_exceptions"]] == ["patient001"]
    assert [e["pid"] for e in sanity["dcm_exceptions"]] == ["patient002"]
    assert sanity["nor_exceptions"][0]["lv_ef_pct"] == pytest.approx(41.67, abs=0.1)
    assert sanity["passed"] is False


def test_ef_sanity_check_on_a_table_without_groups():
    df = pd.DataFrame({"pid": ["patient001"]})
    assert ef_sanity_check(df)["nor_n"] == 0


def test_summary_markdown_mentions_the_numbers(cohort):
    df = reports_to_dataframe(cohort)
    text = summary_markdown(df, sv_agreement(df), ef_sanity_check(df))
    assert "# M1 expert-mask clinical table" in text
    assert "Bland-Altman" in text
    assert "AC-1 class sanity check" in text
    assert "lv_ef_pct" in text
