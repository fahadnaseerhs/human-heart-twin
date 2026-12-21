"""M6 regional feature export and end-to-end per-patient analysis (S5-07).

Exports raw physical units only (mm and %). No z-scores cross into M6
(Research Brief §4 integrity rule).
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

import numpy as np

from hearttwin.io.acdc import Patient
from hearttwin.metrics.function import ejection_fraction_pct
from hearttwin.metrics.volumes import LABELS, structure_volumes_ml, validate_mask
from hearttwin.regional.aha import (
    AHA_SEGMENT_NAMES,
    SegmentMap,
    SegmentStat,
    aggregate_segments,
    rv_insertion_angles_volume,
    segment_map,
    segment_thickening,
)
from hearttwin.regional.thickness import ThicknessVolume, wall_thickness_volume
from hearttwin.regional.zscore import NormalReference, flags, z_scores

M6_FEATURE_KEYS: tuple[str, ...] = (
    "wt_ed_max",
    "wt_ed_mean",
    "wt_ed_std",
    "thickening_mean",
    "thickening_min",
    "thickening_std",
)


def _extract_mean(entry: SegmentStat | float) -> float:
    return float(entry.mean_mm) if isinstance(entry, SegmentStat) else float(entry)


def m6_features(
    segments_ed: Mapping[int, SegmentStat | float],
    segments_es: Mapping[int, SegmentStat | float] | None = None,
    *,
    thickening: Mapping[int, float] | None = None,
) -> dict[str, float]:
    """Compute features 10–15 of the M6 specification in raw units (mm and %).

    Parameters
    ----------
    segments_ed:
        Per-segment ED thickness stats (or raw float mapping) keyed by 1..16.
    segments_es:
        Per-segment ES thickness stats (or raw float mapping) keyed by 1..16.
        Required unless ``thickening`` is passed explicitly.
    thickening:
        Optional precomputed per-segment thickening (%).
    """
    ed_vals = np.asarray(
        [_extract_mean(segments_ed[seg]) for seg in range(1, 17) if seg in segments_ed],
        dtype=np.float64,
    )
    ed_finite = ed_vals[np.isfinite(ed_vals)]

    if thickening is None:
        if segments_es is None:
            raise ValueError("Either segments_es or thickening must be provided")
        th_list: list[float] = []
        for seg in range(1, 17):
            if seg in segments_ed and seg in segments_es:
                t_ed = _extract_mean(segments_ed[seg])
                t_es = _extract_mean(segments_es[seg])
                if np.isfinite(t_ed) and np.isfinite(t_es) and t_ed > 0.0:
                    th_list.append((t_es - t_ed) / t_ed * 100.0)
        th_vals = np.asarray(th_list, dtype=np.float64)
    else:
        th_vals = np.asarray(
            [float(thickening[seg]) for seg in range(1, 17) if seg in thickening],
            dtype=np.float64,
        )
    th_finite = th_vals[np.isfinite(th_vals)]

    return {
        "wt_ed_max": float(ed_finite.max()) if ed_finite.size else float("nan"),
        "wt_ed_mean": float(ed_finite.mean()) if ed_finite.size else float("nan"),
        "wt_ed_std": float(ed_finite.std(ddof=1)) if ed_finite.size >= 2 else float("nan"),
        "thickening_mean": float(th_finite.mean()) if th_finite.size else float("nan"),
        "thickening_min": float(th_finite.min()) if th_finite.size else float("nan"),
        "thickening_std": float(th_finite.std(ddof=1)) if th_finite.size >= 2 else float("nan"),
    }


@dataclass(frozen=True)
class PatientRegionalResult:
    """Complete Module 5 regional wall analysis for one patient."""

    pid: str
    group: str | None
    source: str
    thickness_ed: ThicknessVolume
    thickness_es: ThicknessVolume
    segment_map_ed: SegmentMap
    segment_map_es: SegmentMap
    segments_ed: dict[int, SegmentStat]
    segments_es: dict[int, SegmentStat]
    thickening_pct: dict[int, float]
    features: dict[str, float]
    lv_ef_pct: float

    def to_dict(self, reference: NormalReference | None = None) -> dict[str, Any]:
        """Serialize to JSON-ready dictionary matching the M5 disk output spec."""
        z_ed = z_scores(self.segments_ed, reference, metric="ed_mm") if reference is not None else {}
        z_th = z_scores(self.thickening_pct, reference, metric="thickening_pct") if reference is not None else {}
        flag_list = (
            [f.to_dict() for f in flags(self.segments_ed, self.thickening_pct, reference, ef_pct=self.lv_ef_pct)]
            if reference is not None
            else []
        )

        segments_payload: dict[str, Any] = {}
        for seg in range(1, 17):
            s_ed = self.segments_ed[seg]
            s_es = self.segments_es[seg]
            th = self.thickening_pct[seg]
            entry: dict[str, Any] = {
                "segment": seg,
                "name": AHA_SEGMENT_NAMES[seg],
                "ed_mm": round(s_ed.mean_mm, 3) if np.isfinite(s_ed.mean_mm) else None,
                "ed_std_mm": round(s_ed.std_mm, 3) if np.isfinite(s_ed.std_mm) else None,
                "es_mm": round(s_es.mean_mm, 3) if np.isfinite(s_es.mean_mm) else None,
                "es_std_mm": round(s_es.std_mm, 3) if np.isfinite(s_es.std_mm) else None,
                "thickening_pct": round(th, 2) if np.isfinite(th) else None,
                "n_points_ed": s_ed.n_points,
                "n_points_es": s_es.n_points,
                "n_slices_ed": s_ed.n_slices,
                "n_slices_es": s_es.n_slices,
            }
            if reference is not None:
                entry["ed_z"] = round(z_ed[seg], 3) if np.isfinite(z_ed.get(seg, float("nan"))) else None
                entry["thickening_z"] = round(z_th[seg], 3) if np.isfinite(z_th.get(seg, float("nan"))) else None
            segments_payload[str(seg)] = entry

        dz, dy, dx = self.thickness_ed.spacing
        return {
            "pid": self.pid,
            "group": self.group,
            "source": self.source,
            "lv_ef_pct": round(self.lv_ef_pct, 2) if np.isfinite(self.lv_ef_pct) else None,
            "spacing_mm": {"dz": round(dz, 4), "dy": round(dy, 4), "dx": round(dx, 4)},
            "slice_order": {
                "ed_source": self.thickness_ed.slice_order_source,
                "es_source": self.thickness_es.slice_order_source,
                "ed_reversed": self.thickness_ed.slice_order_reversed,
                "es_reversed": self.thickness_es.slice_order_reversed,
            },
            "notes": {
                "std_mm": (
                    "spread over endocardial boundary pixels within the segment, "
                    "not a standard error on the mean"
                ),
                "thickening_bias": (
                    "nearest-distance thickness underestimates by 0.1-0.4 mm (sub-pixel), "
                    "which inflates thickening_pct by roughly +3 to +5 points at 1.37-1.56 mm spacing"
                ),
            },
            "reference_label": reference.label if reference is not None else None,
            "segments": segments_payload,
            "m6_features": {
                k: (round(v, 4) if np.isfinite(v) else None) for k, v in self.features.items()
            },
            "flags": flag_list,
            "exclusions": {
                "ed": [{"slice_idx": e.slice_idx, "reason": e.reason} for e in self.thickness_ed.excluded],
                "es": [{"slice_idx": e.slice_idx, "reason": e.reason} for e in self.thickness_es.excluded],
                "n_valid_ed": len(self.thickness_ed.slices),
                "n_excluded_ed": len(self.thickness_ed.excluded),
                "n_valid_es": len(self.thickness_es.slices),
                "n_excluded_es": len(self.thickness_es.excluded),
            },
            "thirds": {
                "ed": self.segment_map_ed.thirds,
                "es": self.segment_map_es.thirds,
            },
        }


def analyze_masks(
    mask_ed: np.ndarray,
    mask_es: np.ndarray,
    spacing: tuple[float, float, float],
    *,
    pid: str = "unknown",
    group: str | None = None,
    source: str = "expert",
    affine: np.ndarray | None = None,
    min_myo_pixels: int = 10,
    min_points: int = 10,
) -> PatientRegionalResult:
    """Run full Module 5 regional wall analysis on ED and ES segmentation masks."""
    ed_arr = validate_mask(mask_ed)
    es_arr = validate_mask(mask_es)

    myo_ed, lv_ed, rv_ed = (ed_arr == LABELS["MYO"]), (ed_arr == LABELS["LV"]), (ed_arr == LABELS["RV"])
    myo_es, lv_es, rv_es = (es_arr == LABELS["MYO"]), (es_arr == LABELS["LV"]), (es_arr == LABELS["RV"])

    th_ed = wall_thickness_volume(myo_ed, lv_ed, spacing, affine=affine, min_myo_pixels=min_myo_pixels)
    th_es = wall_thickness_volume(myo_es, lv_es, spacing, affine=affine, min_myo_pixels=min_myo_pixels)

    rv_ang_ed = rv_insertion_angles_volume(th_ed, myo_ed, lv_ed, rv_ed)
    rv_ang_es = rv_insertion_angles_volume(th_es, myo_es, lv_es, rv_es)

    smap_ed = segment_map(th_ed, rv_ang_ed, n_segments=16)
    smap_es = segment_map(th_es, rv_ang_es, n_segments=16)

    seg_ed = aggregate_segments(smap_ed, min_points=min_points)
    seg_es = aggregate_segments(smap_es, min_points=min_points)
    thickening = segment_thickening(seg_ed, seg_es)
    feats = m6_features(seg_ed, seg_es, thickening=thickening)

    # M5-Q03 Option A: EF comes from the same masks, through M1's own formula --
    # one call site, so M1's table and M5's lv_ef_pct cannot drift apart.
    vols_ed = structure_volumes_ml(ed_arr, spacing)
    vols_es = structure_volumes_ml(es_arr, spacing)
    lv_ef_pct = ejection_fraction_pct(vols_ed["LV"], vols_es["LV"])

    return PatientRegionalResult(
        pid=pid,
        group=group,
        source=source,
        thickness_ed=th_ed,
        thickness_es=th_es,
        segment_map_ed=smap_ed,
        segment_map_es=smap_es,
        segments_ed=seg_ed,
        segments_es=seg_es,
        thickening_pct=thickening,
        features=feats,
        lv_ef_pct=lv_ef_pct,
    )


def analyze_patient(
    patient: Patient,
    *,
    source: str = "expert",
    min_myo_pixels: int = 10,
    min_points: int = 10,
) -> PatientRegionalResult:
    """Run full Module 5 regional wall analysis on a loaded ``Patient``."""
    if patient.mask_ed is None or patient.mask_es is None:
        raise ValueError(f"{patient.pid}: missing ED or ES mask")
    return analyze_masks(
        patient.mask_ed,
        patient.mask_es,
        patient.spacing,
        pid=patient.pid,
        group=patient.group,
        source=source,
        affine=patient.affine,
        min_myo_pixels=min_myo_pixels,
        min_points=min_points,
    )
