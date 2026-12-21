"""Transparent clinical rules baseline for ACDC 5-class diagnosis (M6-T2).

Rules use physical units only (volumes indexed to BSA, EF %, LVMi, wall
thickness mm, thickening %) and return human-readable reasons citing the exact
value and threshold that fired.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

CLASSES: tuple[str, ...] = ("NOR", "DCM", "HCM", "MINF", "ARV")


def _val(row: Mapping[str, Any], key: str, default: float = float("nan")) -> float:
    raw = row.get(key, default)
    try:
        v = float(raw)
    except (TypeError, ValueError):
        return default
    return v


def classify_rules(row: Mapping[str, Any]) -> dict[str, Any]:
    """Classify one patient using transparent CMR diagnostic rules.

    Returns ``{"predicted_class": str, "reasons": list[str], "scores": dict[str, int]}``.
    """
    lv_edvi = _val(row, "lv_edvi")
    lv_ef = _val(row, "lv_ef_pct")
    rv_edvi = _val(row, "rv_edvi")
    rv_ef = _val(row, "rv_ef_pct")
    lvmi = _val(row, "lvmi")
    rv_lv_ratio = _val(row, "rv_lv_edv_ratio")
    wt_max = _val(row, "wt_ed_max")
    th_mean = _val(row, "thickening_mean")
    th_min = _val(row, "thickening_min")
    th_std = _val(row, "thickening_std")

    reasons: list[str] = []
    scores = {c: 0 for c in CLASSES}

    # HCM: thick myocardium (>= 15 mm) or elevated LV mass with preserved/high EF
    if wt_max >= 15.0:
        scores["HCM"] += 3
        reasons.append(f"HCM: max ED wall thickness {wt_max:.1f} mm >= 15.0 mm")
    elif wt_max >= 12.0 and lv_ef >= 50.0:
        scores["HCM"] += 1
        reasons.append(f"HCM borderline: max ED wall thickness {wt_max:.1f} mm >= 12.0 mm with LVEF {lv_ef:.1f}%")
    if lvmi >= 75.0 and lv_ef >= 50.0:
        scores["HCM"] += 2
        reasons.append(f"HCM: LVMi {lvmi:.1f} g/m² >= 75.0 g/m² with preserved LVEF {lv_ef:.1f}%")

    # ARV: dilated / impaired RV, elevated RV/LV ratio
    if rv_edvi >= 110.0:
        scores["ARV"] += 2
        reasons.append(f"ARV: RVEDVi {rv_edvi:.1f} mL/m² >= 110.0 mL/m²")
    if rv_ef <= 42.0:
        scores["ARV"] += 2
        reasons.append(f"ARV: RVEF {rv_ef:.1f}% <= 42.0%")
    if rv_lv_ratio >= 1.25:
        scores["ARV"] += 2
        reasons.append(f"ARV: RV/LV EDV ratio {rv_lv_ratio:.2f} >= 1.25")

    # DCM vs MINF: both have reduced LVEF; DCM is globally dilated & thin, MINF is regional
    if lv_ef < 45.0:
        reasons.append(f"Reduced systolic function: LVEF {lv_ef:.1f}% < 45.0%")
        if lv_edvi >= 110.0:
            scores["DCM"] += 3
            reasons.append(f"DCM: dilated LV (LVEDVi {lv_edvi:.1f} mL/m² >= 110.0 mL/m²)")
        elif lv_edvi >= 95.0:
            scores["DCM"] += 1
            scores["MINF"] += 1
            reasons.append(f"Borderline LV dilation: LVEDVi {lv_edvi:.1f} mL/m²")
        else:
            scores["MINF"] += 2
            reasons.append(f"MINF: impaired LVEF without severe dilation (LVEDVi {lv_edvi:.1f} mL/m²)")

        if th_std >= 22.0 or (th_min < 5.0 and th_mean >= 18.0):
            scores["MINF"] += 2
            reasons.append(f"MINF: heterogeneous regional thickening (min {th_min:.1f}%, SD {th_std:.1f}%)")
        elif th_mean < 25.0:
            scores["DCM"] += 1
            reasons.append(f"DCM: globally depressed thickening (mean {th_mean:.1f}% < 25.0%)")
    elif lv_edvi >= 115.0:
        scores["DCM"] += 2
        reasons.append(f"DCM: severe LV dilation (LVEDVi {lv_edvi:.1f} mL/m² >= 115.0 mL/m²)")

    # Normal fallback if no pathology rules fired strongly
    if max(scores[c] for c in ("DCM", "HCM", "MINF", "ARV")) <= 1:
        scores["NOR"] += 2
        if not reasons:
            reasons.append(
                f"NOR: preserved biventricular function (LVEF {lv_ef:.1f}%, RVEF {rv_ef:.1f}%, "
                f"max wall {wt_max:.1f} mm)"
            )
        else:
            reasons.append("NOR: findings below pathology decision thresholds")

    # Deterministic tie-break order: priority of highest score
    predicted = max(CLASSES, key=lambda c: scores[c])
    return {
        "predicted_class": predicted,
        "reasons": reasons,
        "scores": scores,
    }
