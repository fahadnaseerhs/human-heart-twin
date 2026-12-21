"""ACDC-normal reference (NOR training patients only), z-scores, and clinical flags (S5-05, S5-06).

Integrity rule (Research Brief §4):
- The reference is fitted ONLY on the 20 NOR patients of the training split
  (never on test patients, and never exported as an M6 feature).
- It is labelled ``"ACDC-normal reference"`` everywhere, never as a universal
  clinical norm.
"""

from __future__ import annotations

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any

import numpy as np

from hearttwin.io.acdc import split_of
from hearttwin.regional.aha import AHA_SEGMENT_NAMES, SegmentStat, contiguous_groups

_PID_RE = re.compile(r"^patient(\d{3})$")

# One-sided normal deviate for the 5th percentile: Phi^-1(0.05).
LOW_THICKENING_SIGMA: float = 1.645
# How many bull's-eye-adjacent segments must be low before the patient is flagged (M5-Q04).
MIN_ADJACENT_LOW: int = 2
# Deviate for the THIN_WALL gate on mean ED thickness, fitted on the NOR cohort.
THIN_WALL_SIGMA: float = 2.0


@dataclass(frozen=True)
class SegmentReference:
    """Reference distribution for one AHA segment in the NOR training cohort."""

    segment: int
    name: str
    ed_mean_mm: float
    ed_std_mm: float
    ed_n: int
    thickening_mean_pct: float
    thickening_std_pct: float
    thickening_p5_pct: float
    thickening_n: int

    @property
    def thickening_low_pct(self) -> float:
        """Parametric lower bound ``mu - 1.645 sigma`` for this segment's thickening.

        Preferred over ``thickening_p5_pct``: a 5th percentile from n = 20 is
        interpolated between the two smallest values and moves with one patient,
        while the parametric bound uses the whole sample (M5-Q04).
        """
        if not (np.isfinite(self.thickening_mean_pct) and np.isfinite(self.thickening_std_pct)):
            return float("nan")
        return float(self.thickening_mean_pct - LOW_THICKENING_SIGMA * self.thickening_std_pct)


@dataclass(frozen=True)
class NormalReference:
    """Per-segment reference fitted from ACDC NOR training patients."""

    label: str
    group: str
    patient_ids: tuple[str, ...]
    segments: dict[int, SegmentReference]
    #: mean and SD **across patients** of each patient's mean ED thickness (mm),
    #: so the THIN_WALL gate can be set from this cohort instead of a literature
    #: constant that sits far above it (M5-Q04).
    mean_ed_mm: float = float("nan")
    mean_ed_std_mm: float = float("nan")

    @property
    def thin_wall_gate_mm(self) -> float:
        """``mu - 2 sigma`` of per-patient mean ED thickness in the reference cohort."""
        if not (np.isfinite(self.mean_ed_mm) and np.isfinite(self.mean_ed_std_mm)):
            return float("nan")
        return float(self.mean_ed_mm - THIN_WALL_SIGMA * self.mean_ed_std_mm)

    def to_dict(self) -> dict[str, Any]:
        return {
            "label": self.label,
            "group": self.group,
            "n_patients": len(self.patient_ids),
            "patient_ids": list(self.patient_ids),
            "mean_ed_mm": round(self.mean_ed_mm, 3) if np.isfinite(self.mean_ed_mm) else None,
            "mean_ed_std_mm": round(self.mean_ed_std_mm, 3) if np.isfinite(self.mean_ed_std_mm) else None,
            "thin_wall_gate_mm": (
                round(self.thin_wall_gate_mm, 3) if np.isfinite(self.thin_wall_gate_mm) else None
            ),
            "segments": {
                str(seg): {
                    "segment": ref.segment,
                    "name": ref.name,
                    "ed_mean_mm": ref.ed_mean_mm,
                    "ed_std_mm": ref.ed_std_mm,
                    "ed_n": ref.ed_n,
                    "thickening_mean_pct": ref.thickening_mean_pct,
                    "thickening_std_pct": ref.thickening_std_pct,
                    "thickening_p5_pct": ref.thickening_p5_pct,
                    "thickening_low_pct": (
                        round(ref.thickening_low_pct, 3) if np.isfinite(ref.thickening_low_pct) else None
                    ),
                    "thickening_n": ref.thickening_n,
                }
                for seg, ref in sorted(self.segments.items())
            },
        }


@dataclass(frozen=True)
class Flag:
    """Self-explaining regional abnormality flag for viewer / patient report."""

    code: str  # "HYPERTROPHY" | "LOW_THICKENING" | "THIN_WALL" | "LOW_EF"
    segment: int | None
    value: float
    threshold: float
    unit: str
    message: str

    def to_dict(self) -> dict[str, Any]:
        return {
            "code": self.code,
            "segment": self.segment,
            "value": round(float(self.value), 3),
            "threshold": round(float(self.threshold), 3),
            "unit": self.unit,
            "message": self.message,
        }


def _extract_ed_value(entry: SegmentStat | float) -> float:
    return float(entry.mean_mm) if isinstance(entry, SegmentStat) else float(entry)


def _extract_metric_value(entry: SegmentStat | float, metric: str) -> float:
    """Pull the value for ``metric``, refusing a thickness where a percentage is meant.

    ``SegmentStat`` only carries thickness, so passing one with
    ``metric="thickening_pct"`` would silently z-score millimetres against a
    percentage mean and SD. That is a type error, not a number worth returning.
    """
    if isinstance(entry, SegmentStat) and metric != "ed_mm":
        raise TypeError(
            f"metric={metric!r} needs per-segment percentages, got SegmentStat "
            f"(segment {entry.segment}), which carries thickness in mm only"
        )
    return _extract_ed_value(entry)


def _resolve_patient_entry(
    container: Mapping[str, Any] | Sequence[Any],
    idx: int,
    pid: str,
) -> Any:
    if isinstance(container, Mapping):
        return container[pid]
    return container[idx]


def fit_normal_reference(
    per_patient_ed: Mapping[str, Mapping[int, SegmentStat | float]] | Sequence[Mapping[int, SegmentStat | float]],
    per_patient_thickening: Mapping[str, Mapping[int, float]] | Sequence[Mapping[int, float]],
    patient_ids: Sequence[str],
    *,
    groups: Mapping[str, str] | Sequence[str] | None = None,
    group: str = "NOR",
) -> NormalReference:
    """Fit per-segment mean, SD, and 5th percentile from NOR training patients only."""
    pids = list(patient_ids)
    if not pids:
        raise ValueError("patient_ids must not be empty")

    for pid in pids:
        if _PID_RE.fullmatch(pid) and split_of(pid) != "train":
            raise ValueError(f"Leakage guard: test patient {pid!r} cannot be used to fit NormalReference")

    selected_indices: list[int] = []
    selected_pids: list[str] = []
    for idx, pid in enumerate(pids):
        if groups is not None:
            grp = groups[pid] if isinstance(groups, Mapping) else groups[idx]
            if grp != group:
                continue
        selected_indices.append(idx)
        selected_pids.append(pid)

    if not selected_pids:
        raise ValueError(f"No patients matched group={group!r} in patient_ids")

    segments: dict[int, SegmentReference] = {}
    for seg in range(1, 17):
        ed_vals: list[float] = []
        th_vals: list[float] = []
        for idx, pid in zip(selected_indices, selected_pids, strict=True):
            ed_map = _resolve_patient_entry(per_patient_ed, idx, pid)
            th_map = _resolve_patient_entry(per_patient_thickening, idx, pid)
            if seg in ed_map:
                v_ed = _extract_ed_value(ed_map[seg])
                if np.isfinite(v_ed):
                    ed_vals.append(v_ed)
            if seg in th_map:
                v_th = float(th_map[seg])
                if np.isfinite(v_th):
                    th_vals.append(v_th)

        ed_arr = np.asarray(ed_vals, dtype=np.float64)
        th_arr = np.asarray(th_vals, dtype=np.float64)

        ed_mean = float(ed_arr.mean()) if ed_arr.size else float("nan")
        ed_std = float(ed_arr.std(ddof=1)) if ed_arr.size > 1 else float("nan")
        th_mean = float(th_arr.mean()) if th_arr.size else float("nan")
        th_std = float(th_arr.std(ddof=1)) if th_arr.size > 1 else float("nan")
        th_p5 = float(np.percentile(th_arr, 5)) if th_arr.size else float("nan")

        segments[seg] = SegmentReference(
            segment=seg,
            name=AHA_SEGMENT_NAMES[seg],
            ed_mean_mm=ed_mean,
            ed_std_mm=ed_std,
            ed_n=int(ed_arr.size),
            thickening_mean_pct=th_mean,
            thickening_std_pct=th_std,
            thickening_p5_pct=th_p5,
            thickening_n=int(th_arr.size),
        )

    # Per-patient mean ED thickness across segments: the quantity the THIN_WALL
    # gate is compared against, so the gate can come from this cohort (M5-Q04).
    patient_means: list[float] = []
    for idx, pid in zip(selected_indices, selected_pids, strict=True):
        ed_map = _resolve_patient_entry(per_patient_ed, idx, pid)
        vals = [_extract_ed_value(v) for v in ed_map.values()]
        finite = [v for v in vals if np.isfinite(v)]
        if finite:
            patient_means.append(float(np.mean(finite)))
    means_arr = np.asarray(patient_means, dtype=np.float64)

    return NormalReference(
        label="ACDC-normal reference",
        group=group,
        patient_ids=tuple(selected_pids),
        segments=segments,
        mean_ed_mm=float(means_arr.mean()) if means_arr.size else float("nan"),
        mean_ed_std_mm=float(means_arr.std(ddof=1)) if means_arr.size > 1 else float("nan"),
    )


def z_scores(
    segments: Mapping[int, SegmentStat | float],
    reference: NormalReference,
    *,
    metric: str = "ed_mm",
) -> dict[int, float]:
    """Compute per-segment z-scores against ``reference`` (display aid only, never M6 features)."""
    if metric not in ("ed_mm", "thickening_pct"):
        raise ValueError(f"Unknown metric {metric!r}; expected 'ed_mm' or 'thickening_pct'")

    out: dict[int, float] = {}
    for seg in range(1, 17):
        if seg not in segments or seg not in reference.segments:
            out[seg] = float("nan")
            continue
        val = _extract_metric_value(segments[seg], metric)
        ref = reference.segments[seg]
        mu = ref.ed_mean_mm if metric == "ed_mm" else ref.thickening_mean_pct
        sd = ref.ed_std_mm if metric == "ed_mm" else ref.thickening_std_pct
        if np.isfinite(val) and np.isfinite(mu) and np.isfinite(sd) and sd > 0.0:
            out[seg] = float((val - mu) / sd)
        else:
            out[seg] = float("nan")
    return out


def flags(
    segments_ed: Mapping[int, SegmentStat | float],
    thickening: Mapping[int, float],
    reference: NormalReference,
    *,
    ef_pct: float | None = None,
    hypertrophy_mm: float = 15.0,
    thin_wall_mm: float | None = None,
    thin_wall_ef_pct: float = 40.0,
    low_thickening_sigma: float = LOW_THICKENING_SIGMA,
    min_adjacent_low: int = MIN_ADJACENT_LOW,
) -> list[Flag]:
    """Return self-explaining regional flags (S5-06), calibrated per M5-Q04.

    ``HYPERTROPHY`` (any segment ED >= 15 mm) is unchanged: it is the one rule the
    cohort supports as written (11 of 20 HCM, zero false positives). ``>=`` rather
    than ``>`` because the criterion is a thickness of *at least* 15 mm and at
    0.70-1.92 mm in-plane spacing the boundary is one quantisation step wide.

    The other two were recalibrated on 2026-12-16 after they were measured on the
    100 ACDC training patients:

    - ``LOW_THICKENING`` compares against ``mu - 1.645 sigma`` per segment rather
      than a p5 interpolated from n = 20, and reports a finding only when at
      least ``min_adjacent_low`` **bull's-eye-adjacent** segments are low. Sixteen
      independent per-segment tests flagged 11 of 20 healthy patients
      (``1 - 0.95 ** 16 = 56%``); requiring a contiguous group asks for the
      spatially coherent pattern a real wall-motion abnormality makes.
    - ``THIN_WALL``'s gate comes from the reference cohort
      (``reference.thin_wall_gate_mm``, i.e. ``mu - 2 sigma`` of per-patient mean
      ED thickness = **5.15 mm** here) unless ``thin_wall_mm`` is passed
      explicitly. The old 12 mm literature constant sits well above the normal
      mean of ~7 mm, so it was true for everyone and the flag reduced to
      ``ef_pct < thin_wall_ef_pct``.
    - ``LOW_EF`` was added because the recalibration above answered a question the
      flag could not: in this cohort DCM mean wall thickness is **not** below
      normal (7.34 mm vs NOR 7.05 mm, Mann-Whitney ``p = 0.905``), so *no* gate
      fitted on NOR can reproduce the DCM pattern -- the cohort-fitted
      ``THIN_WALL`` fires on 0 of 100 patients. The pumping half of that pattern
      is therefore reported under its own name instead of borrowing a thickness
      label. ``THIN_WALL`` remains a strict subset of ``LOW_EF`` and stays in
      place for cohorts or model masks where the wall genuinely is thin.

    Thresholds are fitted on this cohort and are labelled as such everywhere:
    they are not universal clinical norms (Research Brief section 4).
    """
    out: list[Flag] = []
    ed_vals: list[float] = []
    low_candidates: dict[int, tuple[float, float]] = {}

    for seg in range(1, 17):
        if seg in segments_ed:
            v_ed = _extract_ed_value(segments_ed[seg])
            if np.isfinite(v_ed):
                ed_vals.append(v_ed)
                if v_ed >= hypertrophy_mm:
                    out.append(
                        Flag(
                            code="HYPERTROPHY",
                            segment=seg,
                            value=v_ed,
                            threshold=hypertrophy_mm,
                            unit="mm",
                            message=(
                                f"Segment {seg} ({AHA_SEGMENT_NAMES[seg]}) ED thickness "
                                f"{v_ed:.1f} mm >= {hypertrophy_mm:.1f} mm"
                            ),
                        )
                    )
        if seg in thickening and seg in reference.segments:
            v_th = float(thickening[seg])
            ref_seg = reference.segments[seg]
            if np.isfinite(ref_seg.thickening_mean_pct) and np.isfinite(ref_seg.thickening_std_pct):
                bound = float(
                    ref_seg.thickening_mean_pct - low_thickening_sigma * ref_seg.thickening_std_pct
                )
            else:
                bound = float("nan")
            if np.isfinite(v_th) and np.isfinite(bound) and v_th < bound:
                low_candidates[seg] = (v_th, bound)

    # A single low segment is one of sixteen tests; a real regional abnormality
    # covers a contiguous patch of the bull's eye. Only groups of at least
    # min_adjacent_low adjacent segments are reported (M5-Q04).
    for group in contiguous_groups(set(low_candidates)):
        if len(group) < min_adjacent_low:
            continue
        group_names = ", ".join(str(seg) for seg in sorted(group))
        for seg in sorted(group):
            v_th, bound = low_candidates[seg]
            out.append(
                Flag(
                    code="LOW_THICKENING",
                    segment=seg,
                    value=v_th,
                    threshold=bound,
                    unit="%",
                    message=(
                        f"Segment {seg} ({AHA_SEGMENT_NAMES[seg]}) thickening "
                        f"{v_th:.1f}% < ACDC-normal mu - {low_thickening_sigma:g} sigma "
                        f"({bound:.1f}%), in an adjacent group of {len(group)} "
                        f"segment(s): {group_names}"
                    ),
                )
            )

    if ef_pct is not None and np.isfinite(ef_pct) and ef_pct < thin_wall_ef_pct:
        out.append(
            Flag(
                code="LOW_EF",
                segment=None,
                value=float(ef_pct),
                threshold=thin_wall_ef_pct,
                unit="%",
                message=f"LV EF {ef_pct:.1f}% < {thin_wall_ef_pct:.1f}% (computed from these masks)",
            )
        )

    if ed_vals and ef_pct is not None and np.isfinite(ef_pct):
        gate = reference.thin_wall_gate_mm if thin_wall_mm is None else float(thin_wall_mm)
        mean_ed = float(np.mean(ed_vals))
        if np.isfinite(gate) and mean_ed < gate and ef_pct < thin_wall_ef_pct:
            out.append(
                Flag(
                    code="THIN_WALL",
                    segment=None,
                    value=mean_ed,
                    threshold=gate,
                    unit="mm",
                    message=(
                        f"Mean ED thickness {mean_ed:.1f} mm < {gate:.1f} mm "
                        f"(ACDC-normal mu - {THIN_WALL_SIGMA:g} sigma) with LV EF "
                        f"{ef_pct:.1f}% < {thin_wall_ef_pct:.1f}%"
                    ),
                )
            )

    return out
