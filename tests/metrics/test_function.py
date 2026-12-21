"""M1-T1 S1-02 to S1-04: stroke volume, ejection fraction, LV mass, BSA."""

from __future__ import annotations

import numpy as np
import pytest

import phantoms
from hearttwin.metrics.function import (
    bsa_mosteller,
    ejection_fraction_pct,
    index_by_bsa,
    lv_mass_g,
    ventricle_function,
)
from hearttwin.metrics.volumes import LABELS

SPACING = phantoms.SPACING


def test_ef_of_known_volumes():
    """AC-1: EDV 120 mL, ESV 50 mL -> EF 58.33% within 0.01."""
    assert ejection_fraction_pct(120.0, 50.0) == pytest.approx(58.333333, abs=0.01)


def test_ventricle_function_on_exact_phantoms():
    """The same check through the mask path: a phantom with EDV 120 and ESV 50."""
    mask_ed = phantoms.mask_with_exact_volumes({LABELS["LV"]: 120.0}, SPACING)
    mask_es = phantoms.mask_with_exact_volumes({LABELS["LV"]: 50.0}, SPACING)

    result = ventricle_function(mask_ed, mask_es, SPACING, LABELS["LV"])
    assert result["edv_ml"] == pytest.approx(120.0, abs=0.03)
    assert result["esv_ml"] == pytest.approx(50.0, abs=0.03)
    assert result["sv_ml"] == pytest.approx(70.0, abs=0.05)
    assert result["ef_pct"] == pytest.approx(58.333333, abs=0.05)


def test_ventricle_function_rv_uses_label_1():
    mask_ed = phantoms.mask_with_exact_volumes({LABELS["RV"]: 150.0, LABELS["LV"]: 120.0}, SPACING)
    mask_es = phantoms.mask_with_exact_volumes({LABELS["RV"]: 75.0, LABELS["LV"]: 50.0}, SPACING)

    rv = ventricle_function(mask_ed, mask_es, SPACING, LABELS["RV"])
    lv = ventricle_function(mask_ed, mask_es, SPACING, LABELS["LV"])
    assert rv["ef_pct"] == pytest.approx(50.0, abs=0.05)
    assert lv["ef_pct"] == pytest.approx(58.333333, abs=0.05)


def test_ef_is_nan_and_warns_when_edv_is_zero():
    """Rule 1 of the plan: never a crash, never a 0."""
    with pytest.warns(RuntimeWarning, match="undefined"):
        value = ejection_fraction_pct(0.0, 0.0)
    assert np.isnan(value)


def test_ef_nan_through_an_empty_ed_mask():
    empty = np.zeros((10, 32, 32), dtype=np.uint8)
    with pytest.warns(RuntimeWarning):
        result = ventricle_function(empty, empty, SPACING, LABELS["LV"])
    assert result["edv_ml"] == 0.0
    assert np.isnan(result["ef_pct"])


def test_negative_ef_is_reported_not_clipped():
    """An ES volume larger than ED is a segmentation failure; the number must show it."""
    assert ejection_fraction_pct(50.0, 60.0) == pytest.approx(-20.0)


def test_lv_mass_is_density_times_myocardial_volume():
    mask_ed = phantoms.mask_with_exact_volumes({LABELS["MYO"]: 100.0}, SPACING)
    assert lv_mass_g(mask_ed, SPACING) == pytest.approx(105.0, abs=0.05)


def test_lv_mass_on_the_shell_phantom():
    outer, inner = (30.0, 40.0, 40.0), (22.0, 30.0, 30.0)
    shell = phantoms.ellipsoid_shell(outer, inner, shape=(40, 128, 128), spacing=SPACING)
    mask = shell.astype(np.uint8) * LABELS["MYO"]
    expected_volume = phantoms.ellipsoid_volume_ml(outer) - phantoms.ellipsoid_volume_ml(inner)
    assert lv_mass_g(mask, SPACING) == pytest.approx(1.05 * expected_volume, rel=0.05)


def test_lv_mass_rejects_a_bad_density():
    mask = np.zeros((4, 8, 8), dtype=np.uint8)
    with pytest.raises(ValueError, match="density"):
        lv_mass_g(mask, SPACING, density_g_per_ml=0.0)


def test_bsa_mosteller_reference_values():
    """AC-2: both published checks."""
    assert bsa_mosteller(170, 70) == pytest.approx(1.818, abs=0.001)
    assert bsa_mosteller(184, 95) == pytest.approx(2.204, abs=0.001)  # patient001


@pytest.mark.parametrize("height,weight", [(0, 70), (170, 0), (-170, 70), (np.nan, 70)])
def test_bsa_rejects_impossible_body_measurements(height, weight):
    with pytest.raises(ValueError):
        bsa_mosteller(height, weight)


def test_index_by_bsa():
    assert index_by_bsa(180.0, 1.8) == pytest.approx(100.0)


def test_index_by_bsa_is_nan_for_a_bad_bsa():
    with pytest.warns(RuntimeWarning):
        assert np.isnan(index_by_bsa(180.0, 0.0))
