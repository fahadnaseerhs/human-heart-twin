"""Cohort tables and sanity checks over many clinical reports (M1-T2, S1-08 to S1-12).

Pure transforms on `ClinicalReport` objects and DataFrames. Loading patients and
writing files is the caller's job (see `hearttwin.cli`), so this module stays
testable without any data on disk.
"""

from __future__ import annotations

from collections.abc import Iterable
from typing import Any

import numpy as np
import pandas as pd

from hearttwin.metrics.report import TABLE_COLUMNS, ClinicalReport

#: ACDC diagnostic groups. "RV" is the ACDC spelling of the ARV class.
ACDC_GROUPS: tuple[str, ...] = ("NOR", "MINF", "DCM", "HCM", "RV")

#: Metrics shown in the class-wise figures (S1-09).
CLASSWISE_METRICS: tuple[str, ...] = ("lv_ef_pct", "lv_edvi", "rv_ef_pct", "rv_edvi", "lvmi")


def reports_to_dataframe(reports: Iterable[ClinicalReport]) -> pd.DataFrame:
    """One row per report, columns in `TABLE_COLUMNS` order."""
    rows = [r.as_row() for r in reports]
    df = pd.DataFrame(rows, columns=list(TABLE_COLUMNS))
    if not df.empty:
        df = df.sort_values("pid").reset_index(drop=True)
    return df


def sv_agreement(df: pd.DataFrame) -> dict[str, Any]:
    """Bland-Altman agreement between LV and RV stroke volume (S1-10).

    Without a shunt or valve regurgitation the two ventricles move the same
    blood per beat, so a large difference is evidence of a segmentation error
    rather than of physiology. Returns the bias, the limits of agreement, the
    correlation, and the patients outside the limits.
    """
    usable = df.dropna(subset=["lv_sv_ml", "rv_sv_ml"])
    lv = usable["lv_sv_ml"].astype(float).to_numpy()
    rv = usable["rv_sv_ml"].astype(float).to_numpy()
    diff = lv - rv
    mean = (lv + rv) / 2.0

    n = int(diff.size)
    if n == 0:
        return {"n": 0, "bias_ml": float("nan"), "sd_ml": float("nan"), "outliers": []}

    bias = float(np.mean(diff))
    sd = float(np.std(diff, ddof=1)) if n > 1 else float("nan")
    loa_low, loa_high = bias - 1.96 * sd, bias + 1.96 * sd
    r = float(np.corrcoef(lv, rv)[0, 1]) if n > 1 else float("nan")

    outside = usable.loc[(diff < loa_low) | (diff > loa_high)]
    outliers = [
        {
            "pid": row.pid,
            "group": row.group,
            "lv_sv_ml": float(row.lv_sv_ml),
            "rv_sv_ml": float(row.rv_sv_ml),
            "difference_ml": float(row.lv_sv_ml - row.rv_sv_ml),
        }
        for row in outside.itertuples()
    ]
    return {
        "n": n,
        "bias_ml": bias,
        "sd_ml": sd,
        "loa_low_ml": loa_low,
        "loa_high_ml": loa_high,
        "pearson_r": r,
        "mean_abs_difference_ml": float(np.mean(np.abs(diff))),
        "mean_sv_ml": float(np.mean(mean)),
        "outliers": outliers,
    }


def classwise_summary(df: pd.DataFrame, metrics: tuple[str, ...] = CLASSWISE_METRICS) -> pd.DataFrame:
    """Mean, SD, min, max and n of each metric per ACDC group (S1-09)."""
    present = [m for m in metrics if m in df.columns]
    rows = []
    for group, chunk in df.groupby("group", dropna=True):
        for metric in present:
            series = chunk[metric].astype(float).dropna()
            rows.append(
                {
                    "group": group,
                    "metric": metric,
                    "n": int(len(series)),
                    "mean": float(series.mean()) if len(series) else float("nan"),
                    "sd": float(series.std(ddof=1)) if len(series) > 1 else float("nan"),
                    "min": float(series.min()) if len(series) else float("nan"),
                    "max": float(series.max()) if len(series) else float("nan"),
                }
            )
    out = pd.DataFrame(rows)
    if out.empty:
        return out
    order = {g: i for i, g in enumerate(ACDC_GROUPS)}
    out["_order"] = out["group"].map(lambda g: order.get(g, len(order)))
    return out.sort_values(["_order", "metric"]).drop(columns="_order").reset_index(drop=True)


def ef_sanity_check(df: pd.DataFrame, nor_min_ef: float = 50.0, dcm_max_ef: float = 40.0) -> dict[str, Any]:
    """M1-T2 AC-1: NOR patients should all have LV EF above 50%, DCM below 40%.

    These are the ACDC class definitions, so a violation is either a label
    problem, a mask problem, or a genuinely borderline patient. The exceptions
    are listed so the Researcher can judge which, rather than being summarised
    into a pass or fail.
    """
    result: dict[str, Any] = {
        "nor_min_ef": nor_min_ef,
        "dcm_max_ef": dcm_max_ef,
        "nor_n": 0,
        "dcm_n": 0,
        "nor_exceptions": [],
        "dcm_exceptions": [],
    }
    if "group" not in df.columns or "lv_ef_pct" not in df.columns:
        return result

    def exceptions(group: str, predicate) -> list[dict[str, Any]]:
        chunk = df[df["group"] == group]
        bad = chunk[chunk["lv_ef_pct"].astype(float).map(predicate)]
        return [
            {"pid": row.pid, "lv_ef_pct": float(row.lv_ef_pct), "lv_edvi": float(row.lv_edvi)}
            for row in bad.itertuples()
        ]

    result["nor_n"] = int((df["group"] == "NOR").sum())
    result["dcm_n"] = int((df["group"] == "DCM").sum())
    result["nor_exceptions"] = exceptions("NOR", lambda ef: not (ef > nor_min_ef))
    result["dcm_exceptions"] = exceptions("DCM", lambda ef: not (ef < dcm_max_ef))
    result["passed"] = not result["nor_exceptions"] and not result["dcm_exceptions"]
    return result


def body_size_summary(df: pd.DataFrame) -> pd.DataFrame:
    """S1-12: min / median / max of height, weight and BSA over the cohort.

    R01 (the personal twin) needs this to answer "is this person inside the
    population the model was fitted on?" before quoting a number at them.
    """
    rows = []
    for column, unit in (("height_cm", "cm"), ("weight_kg", "kg"), ("bsa_m2", "m2")):
        if column not in df.columns:
            continue
        series = df[column].astype(float).dropna()
        rows.append(
            {
                "measure": column,
                "unit": unit,
                "n": int(len(series)),
                "min": float(series.min()) if len(series) else float("nan"),
                "p25": float(series.quantile(0.25)) if len(series) else float("nan"),
                "median": float(series.median()) if len(series) else float("nan"),
                "p75": float(series.quantile(0.75)) if len(series) else float("nan"),
                "max": float(series.max()) if len(series) else float("nan"),
                "mean": float(series.mean()) if len(series) else float("nan"),
                "sd": float(series.std(ddof=1)) if len(series) > 1 else float("nan"),
            }
        )
    return pd.DataFrame(rows)


def completeness_check(df: pd.DataFrame, expected_rows: int = 100) -> dict[str, Any]:
    """M1-T2 AC-3: the right number of rows, and no NaN in the core volumes."""
    core = ["lv_edv_ml", "lv_esv_ml", "lv_ef_pct", "rv_edv_ml", "rv_esv_ml", "rv_ef_pct"]
    present = [c for c in core if c in df.columns]
    nan_counts = {c: int(df[c].isna().sum()) for c in present}
    return {
        "rows": int(len(df)),
        "expected_rows": expected_rows,
        "rows_ok": len(df) == expected_rows,
        "nan_counts": nan_counts,
        "no_nan": all(v == 0 for v in nan_counts.values()),
        "passed": len(df) == expected_rows and all(v == 0 for v in nan_counts.values()),
    }


def summary_markdown(df: pd.DataFrame, agreement: dict[str, Any], sanity: dict[str, Any]) -> str:
    """A human-readable summary of the cohort table, for `reports/tables/`."""
    lines: list[str] = ["# M1 expert-mask clinical table", ""]
    lines.append(f"Patients: {len(df)}. Source: {sorted(set(df['source'])) if len(df) else '-'}.")
    lines.append("")

    lines.append("## Class-wise summary")
    lines.append("")
    summary = classwise_summary(df)
    if summary.empty:
        lines.append("_No grouped patients._")
    else:
        lines.append("| group | metric | n | mean | SD | min | max |")
        lines.append("|---|---|---|---|---|---|---|")
        for row in summary.itertuples():
            lines.append(
                f"| {row.group} | {row.metric} | {row.n} | {row.mean:.1f} | {row.sd:.1f} "
                f"| {row.min:.1f} | {row.max:.1f} |"
            )
    lines.append("")

    lines.append("## LV vs RV stroke volume (Bland-Altman)")
    lines.append("")
    if agreement.get("n"):
        lines.append(
            f"n = {agreement['n']}, bias = {agreement['bias_ml']:.2f} mL, SD = {agreement['sd_ml']:.2f} mL, "
            f"limits of agreement {agreement['loa_low_ml']:.2f} to {agreement['loa_high_ml']:.2f} mL, "
            f"Pearson r = {agreement['pearson_r']:.3f}."
        )
        lines.append("")
        if agreement["outliers"]:
            lines.append("Outside the limits of agreement:")
            lines.append("")
            lines.append("| pid | group | LV SV (mL) | RV SV (mL) | difference (mL) |")
            lines.append("|---|---|---|---|---|")
            for o in agreement["outliers"]:
                lines.append(
                    f"| {o['pid']} | {o['group']} | {o['lv_sv_ml']:.1f} | {o['rv_sv_ml']:.1f} "
                    f"| {o['difference_ml']:+.1f} |"
                )
        else:
            lines.append("No patient falls outside the limits of agreement.")
    else:
        lines.append("_Not computed._")
    lines.append("")

    lines.append("## AC-1 class sanity check")
    lines.append("")
    lines.append(
        f"NOR (n = {sanity.get('nor_n', 0)}) expected LV EF > {sanity.get('nor_min_ef')}%: "
        f"{len(sanity.get('nor_exceptions', []))} exception(s)."
    )
    lines.append(
        f"DCM (n = {sanity.get('dcm_n', 0)}) expected LV EF < {sanity.get('dcm_max_ef')}%: "
        f"{len(sanity.get('dcm_exceptions', []))} exception(s)."
    )
    for name, key in (("NOR", "nor_exceptions"), ("DCM", "dcm_exceptions")):
        for e in sanity.get(key, []):
            lines.append(f"- {name} {e['pid']}: LV EF {e['lv_ef_pct']:.1f}%, LVEDVi {e['lv_edvi']:.1f} mL/m2")
    lines.append("")
    return "\n".join(lines)
