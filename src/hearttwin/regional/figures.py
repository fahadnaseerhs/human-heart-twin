"""Diagnostic and publication figures for Module 5 (S5-04, AC-2, §8 of Brief).

Uses Matplotlib's Agg backend only (no seaborn) so it runs headless in CI.
"""

from __future__ import annotations

from collections.abc import Mapping
from pathlib import Path
from typing import Any

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402
from matplotlib import cm, colors  # noqa: E402
from scipy.stats import mannwhitneyu  # noqa: E402

from hearttwin.io.acdc import Patient  # noqa: E402
from hearttwin.metrics.figures import GROUP_COLOURS  # noqa: E402
from hearttwin.metrics.table import ACDC_GROUPS  # noqa: E402
from hearttwin.regional.aha import SegmentStat  # noqa: E402
from hearttwin.regional.features import PatientRegionalResult  # noqa: E402

# Distinct high-contrast palette for 6 segments around each ring.
_RING_COLOURS = ["#e41a1c", "#377eb8", "#4daf4a", "#984ea3", "#ff7f00", "#a65628"]


def _seg_colour(seg: int) -> str:
    if seg <= 6:
        return _RING_COLOURS[(seg - 1) % 6]
    if seg <= 12:
        return _RING_COLOURS[(seg - 7) % 6]
    return _RING_COLOURS[(seg - 13) % 4]


def _draw_aha_bullseye_panel(
    ax: Any,
    values: Mapping[int, float],
    *,
    cmap_name: str,
    vmin: float,
    vmax: float,
    title: str,
    unit: str,
    fmt: str,
    show_names: bool = False,
) -> None:
    ax.set_theta_zero_location("N")
    ax.set_theta_direction(1)  # CCW: N=Anterior, W=Septal, S=Inferior, E=Lateral
    ax.set_ylim(0, 3.45)
    ax.set_xticks([])
    ax.set_yticks([])
    ax.spines["polar"].set_visible(False)

    cmap = matplotlib.colormaps[cmap_name]
    norm = colors.Normalize(vmin=vmin, vmax=vmax)

    # Basal (1-6) and Mid (7-12): 60 deg wedges centered at 0, 60, 120, 180, 240, 300 deg from North.
    for ring_idx, (r_in, r_out, seg_start) in enumerate([(2.0, 3.0, 1), (1.0, 2.0, 7)]):
        _ = ring_idx
        for k in range(6):
            seg = seg_start + k
            theta_center = np.deg2rad(k * 60.0)
            width = np.deg2rad(60.0)
            val = float(values.get(seg, float("nan")))
            face = cmap(norm(val)) if np.isfinite(val) else "#e0e0e0"
            ax.bar(
                theta_center,
                r_out - r_in,
                width=width,
                bottom=r_in,
                color=face,
                edgecolor="black",
                linewidth=1.1,
                align="center",
            )
            r_mid = 0.5 * (r_in + r_out)
            label = f"{seg}\n{val:{fmt}}" if np.isfinite(val) else f"{seg}\nNA"
            if show_names:
                label = f"{seg}"
            rgba = colors.to_rgba(face)
            lum = 0.299 * rgba[0] + 0.587 * rgba[1] + 0.114 * rgba[2]
            txt_col = "white" if lum < 0.48 else "black"
            ax.text(
                theta_center,
                r_mid,
                label,
                ha="center",
                va="center",
                fontsize=8,
                fontweight="bold",
                color=txt_col,
            )

    # Apical (13-16): 90 deg quadrants centered at 0 (Ant), 90 (Sep), 180 (Inf), 270 (Lat).
    r_in, r_out = 0.38, 1.0
    for k in range(4):
        seg = 13 + k
        theta_center = np.deg2rad(k * 90.0)
        width = np.deg2rad(90.0)
        val = float(values.get(seg, float("nan")))
        face = cmap(norm(val)) if np.isfinite(val) else "#e0e0e0"
        ax.bar(
            theta_center,
            r_out - r_in,
            width=width,
            bottom=r_in,
            color=face,
            edgecolor="black",
            linewidth=1.1,
            align="center",
        )
        r_mid = 0.5 * (r_in + r_out)
        label = f"{seg}\n{val:{fmt}}" if np.isfinite(val) else f"{seg}\nNA"
        if show_names:
            label = f"{seg}"
        rgba = colors.to_rgba(face)
        lum = 0.299 * rgba[0] + 0.587 * rgba[1] + 0.114 * rgba[2]
        txt_col = "white" if lum < 0.48 else "black"
        ax.text(
            theta_center,
            r_mid,
            label,
            ha="center",
            va="center",
            fontsize=7.5,
            fontweight="bold",
            color=txt_col,
        )

    # Segment 17 center cap (explicitly omitted); draw border ring without radial seam.
    ax.bar(0.0, r_in, width=2.0 * np.pi, bottom=0.0, color="#f2f2f2", edgecolor="none")
    theta_ring = np.linspace(0.0, 2.0 * np.pi, 180)
    ax.plot(theta_ring, np.full_like(theta_ring, r_in), color="black", linewidth=1.0)
    ax.text(0.0, 0.0, "17\nN/A", ha="center", va="center", fontsize=6.5, color="#555555")

    # Anatomical wall labels around the perimeter, anchored cleanly outside the outer ring.
    wall_specs = [
        (0, "Anterior", "center", "bottom"),
        (90, "Septal", "right", "center"),
        (180, "Inferior", "center", "top"),
        (270, "Lateral", "left", "center"),
    ]
    for deg, wall, ha, va in wall_specs:
        ax.text(np.deg2rad(deg), 3.10, wall, ha=ha, va=va, fontsize=9, fontweight="bold")

    ax.set_title(title, pad=18, fontsize=11, fontweight="bold")
    if not show_names:
        sm = cm.ScalarMappable(norm=norm, cmap=cmap)
        sm.set_array([])
        cbar = plt.colorbar(sm, ax=ax, fraction=0.046, pad=0.09)
        cbar.set_label(unit, fontsize=9)


def plot_orientation_check(
    patient: Patient,
    result: PatientRegionalResult,
    out_path: str | Path,
) -> Path:
    """S5-04 orientation verification plot on one patient (basal, mid, apical + AHA schematic)."""
    out_path = Path(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    smap = result.segment_map_ed
    slice_by_idx = {sl.slice_idx: sl for sl in smap.thickness.slices}

    chosen: list[tuple[str, int]] = []
    for level in ("basal", "mid", "apical"):
        idxs = smap.thirds.get(level, [])
        if idxs:
            chosen.append((level, idxs[len(idxs) // 2]))

    fig = plt.figure(figsize=(4.4 * (len(chosen) + 1), 4.6), dpi=150)

    for panel_i, (level, z) in enumerate(chosen, start=1):
        ax = fig.add_subplot(1, len(chosen) + 1, panel_i)
        img = patient.img_ed[z]
        mask = patient.mask_ed[z] if patient.mask_ed is not None else np.zeros_like(img)
        sl = slice_by_idx[z]
        segs = smap.slice_segments[z]
        rv_info = smap.rv_angles[z]

        # Bounding box around heart (LV + MYO + RV) for a clear zoomed crop.
        fg = mask > 0
        if fg.any():
            rr, cc = np.where(fg)
            pad = 14
            r0, r1 = max(0, int(rr.min()) - pad), min(img.shape[0], int(rr.max()) + pad + 1)
            c0, c1 = max(0, int(cc.min()) - pad), min(img.shape[1], int(cc.max()) + pad + 1)
        else:
            r0, r1, c0, c1 = 0, img.shape[0], 0, img.shape[1]

        ax.imshow(img, cmap="gray", origin="upper")

        # Highlight RV mask subtly in cyan so septal orientation is unmistakable.
        rv_mask = mask == 1
        if rv_mask.any():
            overlay = np.zeros((*img.shape, 4), dtype=np.float32)
            overlay[rv_mask] = [0.0, 0.75, 0.95, 0.28]
            ax.imshow(overlay, origin="upper")
            rv_pts = np.argwhere(rv_mask)
            ax.text(
                float(rv_pts[:, 1].mean()),
                float(rv_pts[:, 0].mean()),
                "RV",
                color="#00e5ff",
                fontsize=9,
                fontweight="bold",
                ha="center",
                va="center",
            )

        # Plot endocardial points coloured by AHA segment, and place segment number labels.
        unique_segs = sorted(np.unique(segs).tolist())
        for seg in unique_segs:
            sel = segs == seg
            pts = sl.points[sel]
            col = _seg_colour(seg)
            ax.scatter(pts[:, 1], pts[:, 0], s=10, color=col, alpha=0.9)
            # Label slightly outside/inside the ring centroid of that segment.
            mr = float(pts[:, 0].mean())
            mc = float(pts[:, 1].mean())
            dr = mr - sl.lv_centroid[0]
            dc = mc - sl.lv_centroid[1]
            norm_r = max(1e-6, float(np.hypot(dr, dc)))
            ax.text(
                mc + 5.0 * dc / norm_r,
                mr + 5.0 * dr / norm_r,
                str(seg),
                color="white",
                fontsize=8.5,
                fontweight="bold",
                ha="center",
                va="center",
                bbox={"boxstyle": "round,pad=0.15", "facecolor": col, "edgecolor": "black", "linewidth": 0.6},
            )

        # Mark LV centroid and anterior/inferior RV insertion points.
        ax.plot(sl.lv_centroid[1], sl.lv_centroid[0], "+", color="yellow", markersize=9, markeredgewidth=1.8)
        if rv_info.point_rc is not None:
            ax.plot(
                rv_info.point_rc[1],
                rv_info.point_rc[0],
                "*",
                color="red",
                markersize=11,
                markeredgecolor="white",
                markeredgewidth=0.6,
                label="Ant RV ins (0°)",
            )
        if rv_info.inferior_point_rc is not None:
            ax.plot(
                rv_info.inferior_point_rc[1],
                rv_info.inferior_point_rc[0],
                "o",
                color="orange",
                markersize=5,
                markeredgecolor="black",
                label="Inf RV ins",
            )

        ax.set_xlim(c0, c1 - 1)
        ax.set_ylim(r1 - 1, r0)
        inh = " (RV angle inherited)" if rv_info.inherited else ""
        ax.set_title(f"{level.title()} z={z}{inh}", fontsize=10, fontweight="bold")
        ax.set_xticks([])
        ax.set_yticks([])
        if panel_i == 1:
            ax.legend(loc="lower right", fontsize=7, framealpha=0.85)

    # 4th panel: AHA 16-segment reference schematic for direct visual comparison.
    ax_ref = fig.add_subplot(1, len(chosen) + 1, len(chosen) + 1, projection="polar")
    dummy = {s: float(((s - 1) % 6) if s <= 12 else ((s - 13) % 4)) for s in range(1, 17)}
    _draw_aha_bullseye_panel(
        ax_ref,
        dummy,
        cmap_name="Pastel1",
        vmin=0.0,
        vmax=6.0,
        title="AHA 16-Segment Reference",
        unit="",
        fmt=".0f",
        show_names=True,
    )

    grp = patient.group or "unknown"
    fig.suptitle(
        f"S5-04 Orientation Check: {patient.pid} ({grp}) — Septum = 2,3 / 8,9 / 14 adjacent to RV",
        fontsize=12,
        fontweight="bold",
    )
    fig.tight_layout(rect=[0, 0, 1, 0.93])
    fig.savefig(out_path, dpi=150)
    plt.close(fig)
    return out_path


def plot_bullseye(
    ed_values: Mapping[int, SegmentStat | float],
    thickening_values: Mapping[int, float],
    title: str,
    out_path: str | Path,
    *,
    n_patients: int | None = None,
) -> Path:
    """Side-by-side AHA 16-segment bull's-eye: ED thickness (mm) and thickening (%)."""
    out_path = Path(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    ed_map = {
        seg: (val.mean_mm if isinstance(val, SegmentStat) else float(val))
        for seg, val in ed_values.items()
    }
    th_map = {seg: float(val) for seg, val in thickening_values.items()}

    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(10.5, 4.8), dpi=150, subplot_kw={"projection": "polar"})
    _draw_aha_bullseye_panel(
        ax1,
        ed_map,
        cmap_name="YlOrRd",
        vmin=4.0,
        vmax=18.0,
        title="ED Wall Thickness",
        unit="Thickness (mm)",
        fmt=".1f",
    )
    _draw_aha_bullseye_panel(
        ax2,
        th_map,
        cmap_name="RdYlGn",
        vmin=0.0,
        vmax=100.0,
        title="Systolic Thickening",
        unit="Thickening (%)",
        fmt=".0f",
    )
    suffix = f" (n = {n_patients})" if n_patients is not None else ""
    fig.suptitle(f"{title}{suffix}", fontsize=13, fontweight="bold")
    fig.tight_layout(rect=[0, 0, 1, 0.92])
    fig.savefig(out_path, dpi=150)
    plt.close(fig)
    return out_path


def _pairwise_mwu(df: pd.DataFrame, col: str, grp_a: str, grp_b: str, alternative: str) -> dict[str, Any]:
    a = df.loc[df["group"] == grp_a, col].astype(float).dropna().to_numpy()
    b = df.loc[df["group"] == grp_b, col].astype(float).dropna().to_numpy()
    if len(a) == 0 or len(b) == 0:
        return {"n_a": int(len(a)), "n_b": int(len(b)), "u_stat": float("nan"), "p_value": float("nan")}
    res = mannwhitneyu(a, b, alternative=alternative)
    return {
        "n_a": int(len(a)),
        "n_b": int(len(b)),
        "median_a": float(np.median(a)),
        "median_b": float(np.median(b)),
        "u_stat": float(res.statistic),
        "p_value": float(res.pvalue),
    }


def plot_ac2_boxplot(features_df: pd.DataFrame, out_path: str | Path) -> dict[str, Any]:
    """AC-2 figure: max segmental ED thickness by class, with Mann-Whitney p and overlap."""
    out_path = Path(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    groups = [g for g in ACDC_GROUPS if g in set(features_df["group"].dropna())]
    data = [features_df.loc[features_df["group"] == g, "wt_ed_max"].astype(float).dropna().to_numpy() for g in groups]

    hcm = features_df.loc[features_df["group"] == "HCM", "wt_ed_max"].astype(float).dropna().to_numpy()
    nor = features_df.loc[features_df["group"] == "NOR", "wt_ed_max"].astype(float).dropna().to_numpy()
    mwu = _pairwise_mwu(features_df, "wt_ed_max", "HCM", "NOR", "greater")

    overlap_hcm = int(np.sum(hcm <= nor.max())) if len(hcm) and len(nor) else 0
    overlap_nor = int(np.sum(nor >= hcm.min())) if len(hcm) and len(nor) else 0

    fig, ax = plt.subplots(figsize=(7.2, 4.6), dpi=150)
    bp = ax.boxplot(data, tick_labels=groups, patch_artist=True, widths=0.55)
    for patch, grp in zip(bp["boxes"], groups, strict=True):
        patch.set_facecolor(GROUP_COLOURS.get(grp, "#888888"))
        patch.set_alpha(0.75)
    for med in bp["medians"]:
        med.set_color("black")
        med.set_linewidth(1.5)

    rng = np.random.default_rng(0)
    for i, (vals, grp) in enumerate(zip(data, groups, strict=True), start=1):
        if len(vals):
            x = rng.normal(loc=i, scale=0.06, size=len(vals))
            ax.scatter(x, vals, s=18, color=GROUP_COLOURS.get(grp, "#333333"), alpha=0.85, edgecolors="white", lw=0.4)

    ax.axhline(15.0, color="#b22222", linestyle="--", linewidth=1.2, label="ACDC HCM criterion (> 15 mm)")
    if len(nor):
        ax.axhspan(float(nor.min()), float(nor.max()), color="#4C72B0", alpha=0.10, label="NOR range (train)")

    ax.set_ylabel("Max Segmental ED Wall Thickness (mm)")
    ax.set_title(
        f"AC-2: HCM vs NOR Max ED Thickness (n={len(features_df)}) — "
        f"MWU p={mwu['p_value']:.2e}, overlap={overlap_hcm} HCM / {overlap_nor} NOR",
        fontsize=10.5,
        fontweight="bold",
    )
    ax.grid(axis="y", alpha=0.3)
    ax.legend(loc="upper right", fontsize=8.5)
    fig.tight_layout()
    fig.savefig(out_path, dpi=150)
    plt.close(fig)

    return {
        **mwu,
        "overlap_hcm_below_nor_max": overlap_hcm,
        "overlap_nor_above_hcm_min": overlap_nor,
        "hcm_above_15mm": int(np.sum(hcm > 15.0)) if len(hcm) else 0,
        "nor_above_15mm": int(np.sum(nor > 15.0)) if len(nor) else 0,
    }


def plot_regional_claims(features_df: pd.DataFrame, out_path: str | Path) -> dict[str, dict[str, Any]]:
    """4-panel boxplot for AC-2, H5-2, H5-3, and H5-4 across the 5 ACDC training groups."""
    out_path = Path(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    specs = [
        ("wt_ed_max", "AC-2: Max ED Thickness (mm)", "HCM", "NOR", "greater", 15.0, "15 mm (HCM)"),
        ("wt_ed_mean", "H5-2: Mean ED Thickness (mm)", "DCM", "NOR", "less", 12.0, "12 mm (DCM)"),
        ("thickening_std", "H5-3: SD of Thickening (%) [MINF vs DCM]", "MINF", "DCM", "greater", None, None),
        ("thickening_min", "H5-4: Min Segmental Thickening (%) [MINF vs DCM]", "MINF", "DCM", "less", None, None),
    ]
    groups = [g for g in ACDC_GROUPS if g in set(features_df["group"].dropna())]
    fig, axes = plt.subplots(2, 2, figsize=(11.5, 8.2), dpi=150)
    stats_out: dict[str, dict[str, Any]] = {}

    for ax, (col, title, ga, gb, alt, thresh, tlabel) in zip(axes.flat, specs, strict=True):
        data = [features_df.loc[features_df["group"] == g, col].astype(float).dropna().to_numpy() for g in groups]
        bp = ax.boxplot(data, tick_labels=groups, patch_artist=True, widths=0.55)
        for patch, grp in zip(bp["boxes"], groups, strict=True):
            patch.set_facecolor(GROUP_COLOURS.get(grp, "#888888"))
            patch.set_alpha(0.75)
        for med in bp["medians"]:
            med.set_color("black")
            med.set_linewidth(1.4)
        if thresh is not None:
            ax.axhline(thresh, color="#b22222", linestyle="--", linewidth=1.0, label=tlabel)
            ax.legend(loc="upper right", fontsize=8)
        mwu = _pairwise_mwu(features_df, col, ga, gb, alt)
        stats_out[col] = mwu
        ax.set_title(f"{title}\n{ga} vs {gb}: MWU p = {mwu['p_value']:.3e}", fontsize=10, fontweight="bold")
        ax.grid(axis="y", alpha=0.3)

    fig.suptitle(f"M5 Stage 3 Biology Checks (n = {len(features_df)} training patients, expert masks)", fontsize=12.5)
    fig.tight_layout(rect=[0, 0, 1, 0.95])
    fig.savefig(out_path, dpi=150)
    plt.close(fig)
    return stats_out
