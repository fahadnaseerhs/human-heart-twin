"""Ventricular function, muscle mass and body surface area (M1-T1, S1-02 to S1-04).

Formulas are the ones recorded in the vault note `Algorithms/Clinical Formulas`:

    SV  = EDV - ESV
    EF  = (EDV - ESV) / EDV x 100 %
    LVM = 1.05 g/mL x V_MYO(ED)
    BSA = sqrt(height[cm] x weight[kg] / 3600)          (Mosteller)
    X_i = X / BSA

Pure functions: no file reading, no rounding, no configuration.
"""

from __future__ import annotations

import math
import warnings

import numpy as np

from hearttwin.metrics.volumes import LABELS, label_volume_ml

#: Myocardial density used for LV mass, in g/mL (Kawel-Boehm 2020 / SCMR 2020).
MYOCARDIAL_DENSITY_G_PER_ML: float = 1.05


def ejection_fraction_pct(edv_ml: float, esv_ml: float) -> float:
    """EF in percent. Returns NaN with a warning when EDV is 0, never 0 and never a crash.

    An EDV of 0 means the structure is missing from the end-diastolic mask (an
    empty prediction, or the wrong label). Reporting 0 % would read as "this
    heart does not pump"; NaN forces the caller to handle it.
    """
    edv = float(edv_ml)
    esv = float(esv_ml)
    if edv == 0.0:
        warnings.warn("EDV is 0 mL: ejection fraction is undefined (NaN)", RuntimeWarning, stacklevel=2)
        return float("nan")
    if not np.isfinite(edv) or not np.isfinite(esv):
        warnings.warn(f"non-finite volumes (edv={edv}, esv={esv}): EF is NaN", RuntimeWarning, stacklevel=2)
        return float("nan")
    return (edv - esv) / edv * 100.0


def ventricle_function(
    mask_ed: np.ndarray,
    mask_es: np.ndarray,
    spacing: tuple[float, float, float],
    label: int,
) -> dict[str, float]:
    """End-diastolic / end-systolic volumes, stroke volume and EF for one structure.

    `label` is an ACDC label: 1 RV, 3 LV (2 MYO is muscle, not a blood pool, so
    its "EF" is meaningless and the caller should use `lv_mass_g` instead).

    Both masks must share the same spacing; a volume is only comparable to
    another volume measured on the same grid.
    """
    edv = label_volume_ml(mask_ed, spacing, label)
    esv = label_volume_ml(mask_es, spacing, label)
    return {
        "edv_ml": edv,
        "esv_ml": esv,
        "sv_ml": edv - esv,
        "ef_pct": ejection_fraction_pct(edv, esv),
    }


def lv_mass_g(
    mask_ed: np.ndarray,
    spacing: tuple[float, float, float],
    density_g_per_ml: float = MYOCARDIAL_DENSITY_G_PER_ML,
) -> float:
    """Left-ventricular mass in grams: density x myocardial volume at end diastole.

    ACDC labels the myocardium of the left ventricle only (label 2), so no
    RV-wall correction is needed.
    """
    density = float(density_g_per_ml)
    if not np.isfinite(density) or density <= 0:
        raise ValueError(f"density_g_per_ml must be finite and > 0, got {density_g_per_ml!r}")
    return density * label_volume_ml(mask_ed, spacing, LABELS["MYO"])


def bsa_mosteller(height_cm: float, weight_kg: float) -> float:
    """Body surface area in m^2 by the Mosteller formula.

    bsa_mosteller(170, 70) == 1.818 m^2; bsa_mosteller(184, 95) == 2.204 m^2.
    """
    h = float(height_cm)
    w = float(weight_kg)
    for name, v in (("height_cm", h), ("weight_kg", w)):
        if not np.isfinite(v) or v <= 0:
            raise ValueError(f"{name} must be finite and > 0, got {v!r}")
    return math.sqrt(h * w / 3600.0)


def index_by_bsa(value: float, bsa_m2: float) -> float:
    """Body-surface-area-indexed value (mL/m^2, g/m^2). NaN when BSA is unusable."""
    bsa = float(bsa_m2)
    if not np.isfinite(bsa) or bsa <= 0:
        warnings.warn(f"BSA {bsa!r} is not usable: indexed value is NaN", RuntimeWarning, stacklevel=2)
        return float("nan")
    return float(value) / bsa
