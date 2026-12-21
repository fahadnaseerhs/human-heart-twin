"""Feature-table assembly for M6 Diagnosis AI (features 1-15 and 18-20 of spec).

All features in a row come strictly from a single mask source (``oof:<run_group>``
or ``expert``) — never mixed. ``group`` is stored separately as the target and
never included in ``FEATURE_COLUMNS``.
"""

from __future__ import annotations

from dataclasses import replace
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from hearttwin.io.acdc import split_of
from hearttwin.io.cache import read_cache
from hearttwin.metrics.report import clinical_report
from hearttwin.metrics.volumes import LABELS, label_volume_ml
from hearttwin.regional.features import analyze_patient
from hearttwin.regional.sources import masks_for_source
from hearttwin.regional.zscore import NormalReference

REPO = Path(__file__).resolve().parents[3]

#: 18 raw-unit features from M1, M5, and Info.cfg (no Group, no z-scores).
FEATURE_COLUMNS: tuple[str, ...] = (
    "lv_edvi",
    "lv_esvi",
    "lv_ef_pct",
    "rv_edvi",
    "rv_esvi",
    "rv_ef_pct",
    "lvmi",
    "rv_lv_edv_ratio",
    "myo_lv_edv_ratio",
    "wt_ed_max",
    "wt_ed_mean",
    "wt_ed_std",
    "thickening_mean",
    "thickening_min",
    "thickening_std",
    "height_cm",
    "weight_kg",
    "bsa_m2",
)

FEATURE_LABELS: dict[str, str] = {
    "lv_edvi": "LVEDVi (mL/m²)",
    "lv_esvi": "LVESVi (mL/m²)",
    "lv_ef_pct": "LVEF (%)",
    "rv_edvi": "RVEDVi (mL/m²)",
    "rv_esvi": "RVESVi (mL/m²)",
    "rv_ef_pct": "RVEF (%)",
    "lvmi": "LVMi (g/m²)",
    "rv_lv_edv_ratio": "RV/LV EDV ratio",
    "myo_lv_edv_ratio": "MYO/LV EDV ratio",
    "wt_ed_max": "Max ED wall (mm)",
    "wt_ed_mean": "Mean ED wall (mm)",
    "wt_ed_std": "SD ED wall (mm)",
    "thickening_mean": "Mean thickening (%)",
    "thickening_min": "Min thickening (%)",
    "thickening_std": "SD thickening (%)",
    "height_cm": "Height (cm)",
    "weight_kg": "Weight (kg)",
    "bsa_m2": "BSA (m²)",
}


def extract_patient_feature_row(
    patient: Any,
    source: str,
    *,
    regional_result: Any | None = None,
) -> dict[str, Any]:
    """Compute one patient's M6 feature dictionary from consistent ED/ES masks."""
    if patient.mask_ed is None or patient.mask_es is None:
        raise ValueError(f"{patient.pid} is missing ED or ES masks for source={source!r}")
    sp = patient.spacing
    rep = clinical_report(patient, source=source)
    lv_edv = float(rep.lv_edv_ml)
    myo_edv = label_volume_ml(patient.mask_ed, sp, LABELS["MYO"])
    rv_edv = float(rep.rv_edv_ml)

    if regional_result is None:
        regional_result = analyze_patient(patient, source=source)
    reg_feats = regional_result.features

    return {
        "pid": patient.pid,
        "source": source,
        "group": patient.group,
        "lv_edvi": float(rep.lv_edvi),
        "lv_esvi": float(rep.lv_esvi),
        "lv_ef_pct": float(rep.lv_ef_pct),
        "rv_edvi": float(rep.rv_edvi),
        "rv_esvi": float(rep.rv_esvi),
        "rv_ef_pct": float(rep.rv_ef_pct),
        "lvmi": float(rep.lvmi),
        "rv_lv_edv_ratio": float(rv_edv / lv_edv) if lv_edv > 0 else float("nan"),
        "myo_lv_edv_ratio": float(myo_edv / lv_edv) if lv_edv > 0 else float("nan"),
        "wt_ed_max": float(reg_feats["wt_ed_max"]),
        "wt_ed_mean": float(reg_feats["wt_ed_mean"]),
        "wt_ed_std": float(reg_feats["wt_ed_std"]),
        "thickening_mean": float(reg_feats["thickening_mean"]),
        "thickening_min": float(reg_feats["thickening_min"]),
        "thickening_std": float(reg_feats["thickening_std"]),
        "height_cm": float(patient.height_cm),
        "weight_kg": float(patient.weight_kg),
        "bsa_m2": float(rep.bsa_m2),
    }


def build_feature_table(
    source: str,
    *,
    split: str = "train",
    cache_root: Path | None = None,
    pred_root: Path | None = None,
    data_root: Path | None = None,
    regional_csv: Path | None = None,
) -> pd.DataFrame:
    """Build the full feature table for ``split`` from a single mask source.

    When ``regional_csv`` exists (e.g. ``outputs/regional/oof_baseline_5fold/features.csv``),
    it reuses the precomputed M5 features directly instead of recomputing wall
    thickness for all 100 patients.
    """
    if split != "train":
        raise ValueError(f"build_feature_table currently supports split='train' only (got {split!r})")
    c_root = cache_root or (REPO / "outputs" / "cache")
    p_root = pred_root or (REPO / "outputs" / "pred")
    pids = [f"patient{i:03d}" for i in range(1, 101) if split_of(f"patient{i:03d}") == split]
    patients = []
    for pid in pids:
        p = read_cache(pid, c_root)
        m_ed, m_es = masks_for_source(p, source, pred_root=p_root)
        patients.append(replace(p, mask_ed=m_ed, mask_es=m_es))

    pre_reg: dict[str, dict[str, float]] = {}
    if regional_csv is not None and Path(regional_csv).is_file():
        reg_df = pd.read_csv(regional_csv)
        for _, r in reg_df.iterrows():
            pre_reg[str(r["pid"])] = {
                k: float(r[k]) if pd.notna(r[k]) else float("nan")
                for k in (
                    "wt_ed_max",
                    "wt_ed_mean",
                    "wt_ed_std",
                    "thickening_mean",
                    "thickening_min",
                    "thickening_std",
                )
            }

    rows: list[dict[str, Any]] = []
    for p in patients:
        if p.pid in pre_reg:
            class _Stub:
                def __init__(self, f: dict[str, float]):
                    self.features = f

            rows.append(extract_patient_feature_row(p, source, regional_result=_Stub(pre_reg[p.pid])))
        else:
            rows.append(extract_patient_feature_row(p, source))

    df = pd.DataFrame(rows)
    if "group" in df.columns:
        df["group"] = df["group"].astype(str).replace({"RV": "ARV"})
    for col in FEATURE_COLUMNS:
        if col in df.columns:
            df[col] = pd.to_numeric(df[col], errors="coerce").replace([np.inf, -np.inf], np.nan)
    return df


def load_normal_reference(path: Path) -> NormalReference | None:
    """Best-effort loader for a saved M5 ``acdc_nor_reference.json``."""
    import json

    from hearttwin.regional.zscore import SegmentReference

    p = Path(path)
    if not p.is_file():
        return None
    raw = json.loads(p.read_text(encoding="utf-8"))
    segs: dict[int, SegmentReference] = {}
    for k, v in raw.get("segments", {}).items():
        segs[int(k)] = SegmentReference(
            segment=int(v["segment"]),
            name=str(v["name"]),
            ed_mean_mm=float(v["ed_mean_mm"]),
            ed_std_mm=float(v["ed_std_mm"]),
            ed_n=int(v["ed_n"]),
            thickening_mean_pct=float(v["thickening_mean_pct"]),
            thickening_std_pct=float(v["thickening_std_pct"]),
            thickening_p5_pct=float(v.get("thickening_p5_pct", float("nan"))),
            thickening_n=int(v["thickening_n"]),
        )
    return NormalReference(
        label=str(raw.get("label", "ACDC-normal reference")),
        group=str(raw.get("group", "NOR")),
        patient_ids=tuple(raw.get("patient_ids", [])),
        segments=segs,
        mean_ed_mm=float(raw.get("mean_ed_mm") or float("nan")),
        mean_ed_std_mm=float(raw.get("mean_ed_std_mm") or float("nan")),
    )
