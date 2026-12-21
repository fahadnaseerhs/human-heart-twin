"""M1-T1 S1-05 and M1-T3 S1-16: the ClinicalReport object and its bundle form."""

from __future__ import annotations

import dataclasses
import json
from dataclasses import dataclass

import numpy as np
import pytest

import phantoms
from hearttwin.metrics.report import TABLE_COLUMNS, clinical_report
from hearttwin.metrics.volumes import LABELS

SPACING = phantoms.SPACING


@dataclass
class StubPatient:
    """Duck-typed stand-in for hearttwin.io.acdc.Patient."""

    pid: str
    mask_ed: np.ndarray
    mask_es: np.ndarray
    spacing: tuple = SPACING
    height_cm: float = 170.0
    weight_kg: float = 70.0
    split: str | None = "train"
    group: str | None = "NOR"


def make_patient(**kwargs) -> StubPatient:
    mask_ed = phantoms.mask_with_exact_volumes({LABELS["LV"]: 120.0, LABELS["RV"]: 130.0, LABELS["MYO"]: 100.0})
    mask_es = phantoms.mask_with_exact_volumes({LABELS["LV"]: 50.0, LABELS["RV"]: 60.0, LABELS["MYO"]: 100.0})
    return StubPatient(pid="patient999", mask_ed=mask_ed, mask_es=mask_es, **kwargs)


def test_report_carries_every_number_and_its_source():
    report = clinical_report(make_patient(), source="expert")

    assert report.pid == "patient999"
    assert report.source == "expert"
    assert report.bsa_m2 == pytest.approx(1.818, abs=0.001)
    assert report.lv_edv_ml == pytest.approx(120.0, abs=0.05)
    assert report.lv_ef_pct == pytest.approx(58.333, abs=0.05)
    assert report.rv_ef_pct == pytest.approx(53.846, abs=0.05)
    assert report.lv_mass_g == pytest.approx(105.0, abs=0.05)


def test_indexed_values_are_value_over_bsa():
    report = clinical_report(make_patient(), source="expert")
    assert report.lv_edvi == pytest.approx(report.lv_edv_ml / report.bsa_m2)
    assert report.lv_esvi == pytest.approx(report.lv_esv_ml / report.bsa_m2)
    assert report.lv_svi == pytest.approx(report.lv_sv_ml / report.bsa_m2)
    assert report.rv_edvi == pytest.approx(report.rv_edv_ml / report.bsa_m2)
    assert report.lvmi == pytest.approx(report.lv_mass_g / report.bsa_m2)


def test_model_source_is_recorded_verbatim():
    report = clinical_report(make_patient(), source="model:abc123")
    assert report.source == "model:abc123"


def test_report_is_frozen():
    """A number must not be editable after the fact: it would lose its provenance."""
    report = clinical_report(make_patient(), source="expert")
    with pytest.raises(dataclasses.FrozenInstanceError):
        report.lv_ef_pct = 0.0  # type: ignore[misc]


def test_nothing_is_rounded():
    """Rule 3 of the plan: rounding happens at display time only."""
    report = clinical_report(make_patient(), source="expert")
    assert report.lv_ef_pct != round(report.lv_ef_pct, 2)


def test_sv_difference_flags_the_lv_rv_mismatch():
    report = clinical_report(make_patient(), source="expert")
    assert report.sv_difference_ml == pytest.approx(report.lv_sv_ml - report.rv_sv_ml)


def test_as_row_has_exactly_the_table_columns():
    row = clinical_report(make_patient(), source="expert").as_row()
    assert tuple(row) == TABLE_COLUMNS
    assert row["dz_mm"] == pytest.approx(SPACING[0])
    assert row["dy_mm"] == pytest.approx(SPACING[1])
    assert row["n_slices"] == 40


def test_missing_es_mask_raises_rather_than_reporting_100_percent():
    patient = make_patient()
    patient.mask_es = None
    with pytest.raises(ValueError, match="mask_es"):
        clinical_report(patient, source="expert")


def test_mismatched_mask_shapes_raise():
    patient = make_patient()
    patient.mask_es = np.zeros((10, 32, 32), dtype=np.uint8)
    with pytest.raises(ValueError, match="shape"):
        clinical_report(patient, source="expert")


def test_bundle_is_json_serialisable_and_labels_the_sex_rule():
    report = clinical_report(make_patient(), source="expert")
    bundle = json.loads(report.to_json())

    assert bundle["schema"] == "hearttwin.function_report.v1"
    assert bundle["source"] == "expert"
    assert bundle["sex"] == "unknown"
    assert bundle["measures"]["lv_ef_pct"]["unit"] == "%"
    assert bundle["measures"]["lv_ef_pct"]["status"] in {"normal", "borderline", "outside"}
    assert "reference" in bundle["measures"]["lv_ef_pct"]
    assert any("Sex was not supplied" in c for c in bundle["caveats"])


def test_bundle_with_a_known_sex_uses_that_range():
    report = clinical_report(make_patient(), source="expert", sex="female")
    bundle = report.to_bundle()
    assert bundle["sex"] == "female"
    assert bundle["measures"]["lv_ef_pct"]["sex_used"] == "female"
    assert bundle["measures"]["lv_ef_pct"]["reference"] == {"low": 52.0, "high": 79.0, "unit": "%"}
    assert not any("Sex was not supplied" in c for c in bundle["caveats"])


def test_bundle_sex_argument_overrides_the_stored_sex():
    report = clinical_report(make_patient(), source="expert", sex="female")
    assert report.to_bundle(sex="male")["measures"]["lv_ef_pct"]["reference"]["low"] == 51.0


def test_bundle_has_no_nan_values():
    """json with allow_nan=False would raise; a missing structure becomes null instead."""
    patient = make_patient()
    patient.mask_ed = phantoms.mask_with_exact_volumes({LABELS["RV"]: 130.0, LABELS["MYO"]: 100.0})
    with pytest.warns(RuntimeWarning):
        report = clinical_report(patient, source="expert")
    bundle = json.loads(report.to_json())
    assert bundle["measures"]["lv_ef_pct"]["value"] is None
