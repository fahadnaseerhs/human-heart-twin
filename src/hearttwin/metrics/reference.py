"""Adult CMR reference ranges and the normal / borderline / outside rule (M1-T3, S1-13 to S1-15).

Source of the ranges
--------------------
Kawel-Bohm N, Hetzel SJ, Ambale-Venkatesh B, et al. "Reference ranges ('normal
values') for cardiovascular magnetic resonance (CMR) in adults and children:
2020 update." *Journal of Cardiovascular Magnetic Resonance* 2020;22:87.
Balanced-SSFP cine, papillary muscles counted inside the blood pool.

The decision that governs this file
-----------------------------------
**M1-Q01 (Owner, 2026-11-28): ask for the patient's sex as an input and use
sex-specific reference ranges.** The sex-agnostic option B is not the policy.

ACDC's `Info.cfg` carries no sex field (confirmed for all 150 patients in
`reports/tables/data_audit.md`), so a batch run over ACDC has no sex to use.
For that case only, `classify` falls back to the union of the two ranges and
says so in `sex_used="unknown"` and in `note`: a value outside **both** ranges
is `outside`, a value outside **one** is `borderline`. Nothing is ever reported
as a sex-specific result when the sex is not known.
"""

from __future__ import annotations

import math
from dataclasses import asdict, dataclass
from typing import Literal

CITATION = (
    "Kawel-Bohm N, et al. Reference ranges ('normal values') for cardiovascular magnetic "
    "resonance (CMR) in adults and children: 2020 update. J Cardiovasc Magn Reson 2020;22:87."
)

Sex = Literal["male", "female", "unknown"]
Status = Literal["normal", "borderline", "outside"]

_MALE_WORDS = {"m", "male", "man", "men"}
_FEMALE_WORDS = {"f", "female", "woman", "women"}
_UNKNOWN_WORDS = {"", "unknown", "u", "n/a", "na", "none", "unspecified"}


@dataclass(frozen=True)
class Range:
    """A closed reference interval, inclusive at both ends."""

    low: float
    high: float
    unit: str

    def contains(self, value: float) -> bool:
        return self.low <= float(value) <= self.high


@dataclass(frozen=True)
class Classification:
    """Where one measurement sits relative to the reference range that was used."""

    metric: str
    value: float
    status: Status
    sex_used: Sex
    low: float
    high: float
    unit: str
    direction: str  # "below", "above", "in-range", or "mixed" when the two sexes disagree
    note: str

    def as_dict(self) -> dict:
        return asdict(self)


#: Reference ranges per metric and sex. Keys match the `ClinicalReport` field names.
REFERENCE: dict[str, dict[str, Range]] = {
    "lv_edvi": {
        "male": Range(47.0, 107.0, "mL/m2"),
        "female": Range(45.0, 93.0, "mL/m2"),
    },
    "lv_ef_pct": {
        "male": Range(51.0, 76.0, "%"),
        "female": Range(52.0, 79.0, "%"),
    },
    "lvmi": {
        "male": Range(36.0, 75.0, "g/m2"),
        "female": Range(30.0, 59.0, "g/m2"),
    },
    "rv_edvi": {
        "male": Range(53.0, 123.0, "mL/m2"),
        "female": Range(48.0, 104.0, "mL/m2"),
    },
    "rv_ef_pct": {
        "male": Range(42.0, 72.0, "%"),
        "female": Range(46.0, 74.0, "%"),
    },
}

#: Human-readable labels for the report and the slides.
METRIC_LABELS: dict[str, str] = {
    "lv_edvi": "LV EDV / BSA",
    "lv_ef_pct": "LV ejection fraction",
    "lvmi": "LV mass / BSA",
    "rv_edvi": "RV EDV / BSA",
    "rv_ef_pct": "RV ejection fraction",
}


def normalise_sex(sex: str | None) -> Sex:
    """Map any spelling of the sex input onto "male", "female" or "unknown"."""
    if sex is None:
        return "unknown"
    key = str(sex).strip().lower()
    if key in _MALE_WORDS:
        return "male"
    if key in _FEMALE_WORDS:
        return "female"
    if key in _UNKNOWN_WORDS:
        return "unknown"
    raise ValueError(f"sex {sex!r} is not recognised; use 'male', 'female' or None")


def has_reference(metric: str) -> bool:
    return metric in REFERENCE


def range_for(metric: str, sex: str | None) -> Range:
    """The reference range used for one metric and sex.

    With an unknown sex this is the **union** of the two ranges, which is the
    widest interval in which nothing can be called abnormal. Use `classify` to
    get the borderline band as well.
    """
    if metric not in REFERENCE:
        raise KeyError(f"no published reference range for {metric!r}; known: {sorted(REFERENCE)}")
    ranges = REFERENCE[metric]
    resolved = normalise_sex(sex)
    if resolved == "unknown":
        male, female = ranges["male"], ranges["female"]
        return Range(min(male.low, female.low), max(male.high, female.high), male.unit)
    return ranges[resolved]


def classify(metric: str, value: float, sex: str | None = None) -> Classification:
    """Classify one measurement as normal, borderline or outside the reference range.

    With a known sex: inside that sex's range is `normal`, outside it is
    `outside`. There is no borderline band, because the range is the published
    one for that patient.

    With an unknown sex (ACDC): outside **both** ranges is `outside`, outside
    exactly **one** is `borderline`, inside both is `normal`.
    """
    if metric not in REFERENCE:
        raise KeyError(f"no published reference range for {metric!r}; known: {sorted(REFERENCE)}")
    v = float(value)
    resolved = normalise_sex(sex)
    male, female = REFERENCE[metric]["male"], REFERENCE[metric]["female"]
    unit = male.unit

    if math.isnan(v):
        used = range_for(metric, sex)
        return Classification(
            metric=metric,
            value=v,
            status="outside",
            sex_used=resolved,
            low=used.low,
            high=used.high,
            unit=unit,
            direction="unknown",
            note="value is NaN (structure missing from the mask); not comparable to any range",
        )

    if resolved != "unknown":
        used = REFERENCE[metric][resolved]
        inside = used.contains(v)
        direction = "in-range" if inside else ("below" if v < used.low else "above")
        return Classification(
            metric=metric,
            value=v,
            status="normal" if inside else "outside",
            sex_used=resolved,
            low=used.low,
            high=used.high,
            unit=unit,
            direction=direction,
            note=f"{resolved} reference range, Kawel-Bohm 2020",
        )

    n_inside = int(male.contains(v)) + int(female.contains(v))
    union = Range(min(male.low, female.low), max(male.high, female.high), unit)
    if n_inside == 2:
        status: Status = "normal"
    elif n_inside == 1:
        status = "borderline"
    else:
        status = "outside"
    if v < union.low:
        direction = "below"
    elif v > union.high:
        direction = "above"
    elif status == "normal":
        direction = "in-range"
    else:
        direction = "mixed"
    return Classification(
        metric=metric,
        value=v,
        status=status,
        sex_used="unknown",
        low=union.low,
        high=union.high,
        unit=unit,
        direction=direction,
        note=(
            "sex not supplied (ACDC Info.cfg has no sex field): union of the male and female "
            "ranges; 'borderline' means outside one of the two. Supply sex for a sex-specific call."
        ),
    )


def classify_report(report, sex: str | None = None) -> dict[str, Classification]:
    """Classify every metric of a `ClinicalReport` that has a published range.

    `sex` overrides `report.sex` when given, so a batch table can be
    reclassified later without recomputing any volume.
    """
    resolved_sex = sex if sex is not None else getattr(report, "sex", None)
    out: dict[str, Classification] = {}
    for metric in REFERENCE:
        value = getattr(report, metric, None)
        if value is None:
            continue
        out[metric] = classify(metric, float(value), resolved_sex)
    return out


def acdc_nor_reference(df, metrics: tuple[str, ...] | None = None, group_column: str = "group") -> dict:
    """ACDC-normal reference (S1-15): mean and SD of each metric over the NOR patients.

    This is a **cohort description of 20 ACDC patients**, not a published
    reference range, and must be labelled "ACDC-normal reference (n=20)"
    wherever it appears. It exists so a measurement can be compared against
    this dataset's own normals, which share its scanners and its mask
    convention (papillary muscles included in the blood pool).
    """
    if metrics is None:
        metrics = tuple(REFERENCE)
    nor = df[df[group_column] == "NOR"]
    out: dict = {
        "label": f"ACDC-normal reference (n={len(nor)})",
        "n": int(len(nor)),
        "caveat": (
            "Cohort mean +/- SD over the ACDC NOR training patients, not a published reference "
            "range. Sex is unknown for every ACDC patient."
        ),
        "metrics": {},
    }
    for metric in metrics:
        if metric not in nor.columns:
            continue
        series = nor[metric].astype(float).dropna()
        out["metrics"][metric] = {
            "label": METRIC_LABELS.get(metric, metric),
            "unit": REFERENCE[metric]["male"].unit if metric in REFERENCE else "",
            "mean": float(series.mean()),
            "sd": float(series.std(ddof=1)) if len(series) > 1 else float("nan"),
            "min": float(series.min()) if len(series) else float("nan"),
            "max": float(series.max()) if len(series) else float("nan"),
            "n": int(len(series)),
        }
    return out
