"""The clinical report: every number for one patient, with its provenance (M1-T1 S1-05, M1-T3 S1-16).

`source` is the whole point of this object. A number computed from the expert
masks and the same number computed from a model's masks must never be confused,
so every report carries `"expert"` or `"model:<run_id>"`, and the comparison
tables in M2 and M9 group by it.

Nothing here reads a file. `clinical_report` takes any object with the fields of
`hearttwin.io.acdc.Patient` (duck-typed, so a cached patient, a model-mask
wrapper or a test stub all work).
"""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass, fields
from typing import Any

import numpy as np

from hearttwin.metrics.function import bsa_mosteller, index_by_bsa, lv_mass_g, ventricle_function
from hearttwin.metrics.volumes import LABELS, validate_mask, validate_spacing

#: Fields written to the CSV in M1-T2, in order.
TABLE_COLUMNS: tuple[str, ...] = (
    "pid",
    "source",
    "split",
    "group",
    "sex",
    "height_cm",
    "weight_kg",
    "bsa_m2",
    "lv_edv_ml",
    "lv_esv_ml",
    "lv_sv_ml",
    "lv_ef_pct",
    "lv_edvi",
    "lv_esvi",
    "lv_svi",
    "rv_edv_ml",
    "rv_esv_ml",
    "rv_sv_ml",
    "rv_ef_pct",
    "rv_edvi",
    "rv_esvi",
    "rv_svi",
    "lv_mass_g",
    "lvmi",
    "dz_mm",
    "dy_mm",
    "dx_mm",
    "n_slices",
)


@dataclass(frozen=True)
class ClinicalReport:
    """Every clinical number for one patient at one source of masks.

    Volumes are in mL, mass in g, indexed values per m^2 of body surface area,
    EF in percent. Nothing is rounded: rounding happens at display time.
    """

    pid: str
    source: str  # "expert" | "model:<run_id>"
    bsa_m2: float

    lv_edv_ml: float
    lv_esv_ml: float
    lv_sv_ml: float
    lv_ef_pct: float

    rv_edv_ml: float
    rv_esv_ml: float
    rv_sv_ml: float
    rv_ef_pct: float

    lv_mass_g: float

    # Body-surface-area-indexed values
    lv_edvi: float
    lv_esvi: float
    lv_svi: float
    rv_edvi: float
    rv_esvi: float
    rv_svi: float
    lvmi: float

    # Context. Optional so a pure-geometry test can build a report without a patient.
    split: str | None = None
    group: str | None = None
    sex: str | None = None  # M1-Q01: asked as an input; None for every ACDC patient
    height_cm: float | None = None
    weight_kg: float | None = None
    spacing: tuple[float, float, float] | None = None
    n_slices: int | None = None

    # ---- derived helpers -------------------------------------------------

    @property
    def sv_difference_ml(self) -> float:
        """LV stroke volume minus RV stroke volume.

        Without a shunt or valve regurgitation these should roughly match; a
        large difference points at a segmentation error (M1-T2 S1-10).
        """
        return self.lv_sv_ml - self.rv_sv_ml

    def as_row(self) -> dict[str, Any]:
        """Flat dict for a CSV row, in `TABLE_COLUMNS` order."""
        data = asdict(self)
        spacing = self.spacing or (float("nan"),) * 3
        data["dz_mm"], data["dy_mm"], data["dx_mm"] = (float(v) for v in spacing)
        data.pop("spacing", None)
        return {column: data.get(column) for column in TABLE_COLUMNS}

    def to_bundle(self, sex: str | None = None) -> dict[str, Any]:
        """The function-report part of `bundle.json` (M1-T3 S1-16).

        Each entry carries the value, its unit, the reference range that was
        used, the status and the sex the range belongs to, so a viewer never has
        to re-derive a threshold and a reader can always see which range applied.
        """
        from hearttwin.metrics.reference import CITATION, METRIC_LABELS, classify_report, normalise_sex

        resolved_sex = normalise_sex(sex if sex is not None else self.sex)
        classified = classify_report(self, resolved_sex)
        measures: dict[str, Any] = {}
        units = {
            "lv_edv_ml": "mL",
            "lv_esv_ml": "mL",
            "lv_sv_ml": "mL",
            "lv_ef_pct": "%",
            "rv_edv_ml": "mL",
            "rv_esv_ml": "mL",
            "rv_sv_ml": "mL",
            "rv_ef_pct": "%",
            "lv_mass_g": "g",
            "lv_edvi": "mL/m2",
            "lv_esvi": "mL/m2",
            "lv_svi": "mL/m2",
            "rv_edvi": "mL/m2",
            "rv_esvi": "mL/m2",
            "rv_svi": "mL/m2",
            "lvmi": "g/m2",
            "bsa_m2": "m2",
        }
        for name, unit in units.items():
            value = getattr(self, name)
            entry: dict[str, Any] = {
                "label": METRIC_LABELS.get(name, name),
                "value": None if value is None or not np.isfinite(value) else float(value),
                "unit": unit,
            }
            if name in classified:
                c = classified[name]
                entry["reference"] = {"low": c.low, "high": c.high, "unit": c.unit}
                entry["status"] = c.status
                entry["direction"] = c.direction
                entry["sex_used"] = c.sex_used
                entry["note"] = c.note
            measures[name] = entry

        return {
            "schema": "hearttwin.function_report.v1",
            "pid": self.pid,
            "source": self.source,
            "split": self.split,
            "group": self.group,
            "sex": resolved_sex,
            "body": {"height_cm": self.height_cm, "weight_kg": self.weight_kg, "bsa_m2": self.bsa_m2},
            "acquisition": {
                "spacing_mm": list(self.spacing) if self.spacing else None,
                "n_slices": self.n_slices,
            },
            "measures": measures,
            "reference_citation": CITATION,
            "caveats": [
                "Volumes come from voxel counting on short-axis slices; no long-axis correction is applied.",
                "Papillary muscles follow the ACDC expert convention of the masks these numbers came from.",
            ]
            + (
                [
                    "Sex was not supplied, so the union of the male and female ranges was used and "
                    "'borderline' means outside one of the two."
                ]
                if resolved_sex == "unknown"
                else []
            ),
        }

    def to_json(self, sex: str | None = None, indent: int = 2) -> str:
        return json.dumps(self.to_bundle(sex), indent=indent, allow_nan=False)


def _field_names() -> tuple[str, ...]:
    return tuple(f.name for f in fields(ClinicalReport))


def clinical_report(patient_like: Any, source: str, sex: str | None = None) -> ClinicalReport:
    """Build a `ClinicalReport` from anything with the `Patient` fields.

    Required attributes: `pid`, `mask_ed`, `mask_es`, `spacing`, `height_cm`,
    `weight_kg`. Optional: `split`, `group`, `sex`.

    Raises ValueError when a mask is missing, rather than returning zeros: a
    patient with no end-systolic mask has no ejection fraction, and silently
    reporting 100 % would be worse than failing.
    """
    pid = getattr(patient_like, "pid", None)
    if not pid:
        raise ValueError("patient_like has no pid")
    mask_ed = getattr(patient_like, "mask_ed", None)
    mask_es = getattr(patient_like, "mask_es", None)
    if mask_ed is None or mask_es is None:
        missing = [n for n, m in (("mask_ed", mask_ed), ("mask_es", mask_es)) if m is None]
        raise ValueError(f"{pid}: {', '.join(missing)} missing; cannot compute a clinical report")

    spacing = validate_spacing(patient_like.spacing)
    mask_ed = validate_mask(mask_ed)
    mask_es = validate_mask(mask_es)
    if mask_ed.shape != mask_es.shape:
        raise ValueError(f"{pid}: ED mask shape {mask_ed.shape} != ES mask shape {mask_es.shape}")

    height_cm = float(patient_like.height_cm)
    weight_kg = float(patient_like.weight_kg)
    bsa = bsa_mosteller(height_cm, weight_kg)

    lv = ventricle_function(mask_ed, mask_es, spacing, LABELS["LV"])
    rv = ventricle_function(mask_ed, mask_es, spacing, LABELS["RV"])
    mass = lv_mass_g(mask_ed, spacing)

    return ClinicalReport(
        pid=str(pid),
        source=str(source),
        bsa_m2=bsa,
        lv_edv_ml=lv["edv_ml"],
        lv_esv_ml=lv["esv_ml"],
        lv_sv_ml=lv["sv_ml"],
        lv_ef_pct=lv["ef_pct"],
        rv_edv_ml=rv["edv_ml"],
        rv_esv_ml=rv["esv_ml"],
        rv_sv_ml=rv["sv_ml"],
        rv_ef_pct=rv["ef_pct"],
        lv_mass_g=mass,
        lv_edvi=index_by_bsa(lv["edv_ml"], bsa),
        lv_esvi=index_by_bsa(lv["esv_ml"], bsa),
        lv_svi=index_by_bsa(lv["sv_ml"], bsa),
        rv_edvi=index_by_bsa(rv["edv_ml"], bsa),
        rv_esvi=index_by_bsa(rv["esv_ml"], bsa),
        rv_svi=index_by_bsa(rv["sv_ml"], bsa),
        lvmi=index_by_bsa(mass, bsa),
        split=getattr(patient_like, "split", None),
        group=getattr(patient_like, "group", None),
        sex=sex if sex is not None else getattr(patient_like, "sex", None),
        height_cm=height_cm,
        weight_kg=weight_kg,
        spacing=spacing,
        n_slices=int(mask_ed.shape[0]),
    )
