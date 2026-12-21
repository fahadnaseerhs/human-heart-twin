"""Figures for the M1 clinical table (S1-09, S1-10).

These go on the slides, so each one is self-explaining: axis units, the
reference band where one exists, and the patient count in the title. Matplotlib
only, no seaborn, and the Agg backend so it runs headless in CI.
"""

from __future__ import annotations

import inspect
from pathlib import Path
from typing import Any

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402

from hearttwin.metrics.reference import METRIC_LABELS, REFERENCE, range_for  # noqa: E402
from hearttwin.metrics.table import ACDC_GROUPS, CLASSWISE_METRICS  # noqa: E402

GROUP_COLOURS = {
    "NOR": "#4C72B0",
    "MINF": "#DD8452",
    "DCM": "#C44E52",
    "HCM": "#937860",
    "RV": "#55A868",
}

#: The cut-offs in the ACDC class definitions (see `Algorithms/Clinical Formulas`).
#: These are the dataset's own labelling rules, not reference ranges, so they are
#: drawn as dashed lines and named for the class they separate.
ACDC_THRESHOLDS: dict[str, list[tuple[float, str]]] = {
    "lv_ef_pct": [(40.0, "DCM / MINF < 40"), (50.0, "NOR > 50"), (55.0, "HCM > 55")],
    "lv_edvi": [(100.0, "DCM > 100")],
    "rv_edvi": [(110.0, "ARV > 110 (men)")],
    "rv_ef_pct": [(40.0, "ARV < 40 / NOR > 40")],
}


def _axis_label(metric: str) -> str:
    label = METRIC_LABELS.get(metric, metric)
    unit = REFERENCE[metric]["male"].unit if metric in REFERENCE else ""
    return f"{label} ({unit})" if unit else label


def classwise_boxplots(
    df: pd.DataFrame,
    out_dir: str | Path,
    metrics: tuple[str, ...] = CLASSWISE_METRICS,
    prefix: str = "m1_classwise",
) -> list[Path]:
    """One boxplot per metric, split by ACDC group (S1-09).

    The shaded band is the sex-unknown reference interval (the union of the
    male and female ranges), labelled as such, so the plot never implies a
    sex-specific judgement the data cannot support.
    """
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    written: list[Path] = []

    groups = [g for g in ACDC_GROUPS if g in set(df["group"].dropna())]
    for metric in metrics:
        if metric not in df.columns:
            continue
        data = [df.loc[df["group"] == g, metric].astype(float).dropna().to_numpy() for g in groups]
        if not any(len(d) for d in data):
            continue

        fig, ax = plt.subplots(figsize=(7.0, 4.2), dpi=150)
        if metric in REFERENCE:
            band = range_for(metric, None)
            ax.axhspan(
                band.low,
                band.high,
                color="#2ca02c",
                alpha=0.10,
                zorder=0,
                label=f"reference {band.low:g}-{band.high:g} {band.unit} (sex unknown: union of both ranges)",
            )
        # matplotlib renamed `labels` to `tick_labels` in 3.9; support both.
        label_kwarg = "tick_labels" if "tick_labels" in inspect.signature(ax.boxplot).parameters else "labels"
        bp = ax.boxplot(
            data, patch_artist=True, widths=0.6, showfliers=False, zorder=2, **{label_kwarg: groups}
        )
        for patch, group in zip(bp["boxes"], groups, strict=True):
            patch.set_facecolor(GROUP_COLOURS.get(group, "#888888"))
            patch.set_alpha(0.55)
        for median in bp["medians"]:
            median.set_color("black")

        for value, caption in ACDC_THRESHOLDS.get(metric, []):
            ax.axhline(value, color="#444444", lw=0.9, ls="--", alpha=0.8, zorder=1)
            ax.annotate(
                caption,
                (len(groups) + 0.45, value),
                fontsize=6.5,
                va="center",
                ha="right",
                color="#444444",
            )

        rng = np.random.default_rng(0)  # fixed jitter so the figure is reproducible
        for i, values in enumerate(data, start=1):
            if len(values):
                jitter = rng.uniform(-0.14, 0.14, size=len(values))
                ax.plot(np.full(len(values), i) + jitter, values, ".", color="black", ms=3.5, alpha=0.6, zorder=3)

        ax.set_ylabel(_axis_label(metric))
        ax.set_xlabel("ACDC group")
        n_total = int(sum(len(d) for d in data))
        ax.set_title(f"{METRIC_LABELS.get(metric, metric)} by ACDC group (n = {n_total}, expert masks)")
        ax.grid(axis="y", alpha=0.25)
        if metric in REFERENCE:
            ax.legend(fontsize=7, loc="best", framealpha=0.9)
        fig.tight_layout()

        path = out_dir / f"{prefix}_{metric}.png"
        fig.savefig(path)
        plt.close(fig)
        written.append(path)
    return written


def bland_altman_sv(df: pd.DataFrame, agreement: dict[str, Any], out_path: str | Path) -> Path:
    """LV vs RV stroke volume agreement (S1-10).

    A Bland-Altman plot, not a scatter against the line of identity: the
    question is whether the difference is centred on zero and how wide it
    spreads, not whether the two correlate.
    """
    out_path = Path(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    usable = df.dropna(subset=["lv_sv_ml", "rv_sv_ml"])
    lv = usable["lv_sv_ml"].astype(float).to_numpy()
    rv = usable["rv_sv_ml"].astype(float).to_numpy()
    mean = (lv + rv) / 2.0
    diff = lv - rv

    fig, ax = plt.subplots(figsize=(7.0, 4.6), dpi=150)
    for group in [g for g in ACDC_GROUPS if g in set(usable["group"].dropna())]:
        sel = (usable["group"] == group).to_numpy()
        ax.plot(mean[sel], diff[sel], "o", ms=5, alpha=0.8, color=GROUP_COLOURS.get(group), label=group)

    bias = agreement.get("bias_ml", float("nan"))
    low = agreement.get("loa_low_ml", float("nan"))
    high = agreement.get("loa_high_ml", float("nan"))
    ax.axhline(0.0, color="black", lw=0.8, ls=":")
    ax.axhline(bias, color="#C44E52", lw=1.3, label=f"bias {bias:+.1f} mL")
    for y, name, va in ((low, "lower", "top"), (high, "upper", "bottom")):
        ax.axhline(y, color="#C44E52", lw=1.0, ls="--", alpha=0.8)
        ax.annotate(
            f"{name} LoA {y:+.1f} mL",
            (0.012, y),
            xycoords=("axes fraction", "data"),
            fontsize=7,
            va=va,
            ha="left",
            color="#C44E52",
        )

    for o in agreement.get("outliers", []):
        x = (o["lv_sv_ml"] + o["rv_sv_ml"]) / 2.0
        ax.annotate(o["pid"].replace("patient", "p"), (x, o["difference_ml"]), fontsize=6, xytext=(3, 3),
                    textcoords="offset points")

    ax.set_xlabel("mean of LV and RV stroke volume (mL)")
    ax.set_ylabel("LV SV - RV SV (mL)")
    ax.set_title(
        f"LV vs RV stroke volume, expert masks (n = {agreement.get('n', len(diff))})\n"
        "they should be equal without a shunt or regurgitation",
        fontsize=10,
    )
    ax.grid(alpha=0.25)
    ax.legend(fontsize=7, ncol=2, loc="best", framealpha=0.9)
    fig.tight_layout()
    fig.savefig(out_path)
    plt.close(fig)
    return out_path


def papillary_check(samples: list[dict], out_path: str | Path) -> Path:
    """S1-11: are the papillary muscles inside the cavity or inside the muscle?

    One mid-ventricular end-diastolic slice per class, with the LV blood pool
    outlined. The question this answers is a convention, not a bug: if the
    papillary muscles are inside the red LV contour, they are counted as blood
    and LV volume runs higher (and LV mass lower) than a convention that
    excludes them. Whichever ACDC does, our volumes must be compared only with
    published values that use the same convention, and the volume ADR records it.

    `samples` is a list of dicts with `pid`, `group`, `image` and `mask`
    (2D arrays of one slice).
    """
    out_path = Path(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    n = len(samples)
    fig, axes = plt.subplots(1, max(n, 1), figsize=(3.0 * max(n, 1), 3.5), dpi=200)
    axes = np.atleast_1d(axes).ravel()

    for ax, sample in zip(axes, samples, strict=False):
        image = np.asarray(sample["image"], dtype=np.float32)
        mask = np.asarray(sample["mask"])
        # Zoom on the heart so the papillary muscles are actually visible.
        rows, cols = np.where(mask > 0)
        if len(rows):
            pad = 25
            r0, r1 = max(rows.min() - pad, 0), min(rows.max() + pad, image.shape[0])
            c0, c1 = max(cols.min() - pad, 0), min(cols.max() + pad, image.shape[1])
            image, mask = image[r0:r1, c0:c1], mask[r0:r1, c0:c1]

        lo, hi = np.percentile(image, [1, 99])
        ax.imshow(image, cmap="gray", vmin=lo, vmax=hi, interpolation="nearest")
        # MYO first, LV last: the two share the endocardial boundary, so whichever
        # is drawn second is the one you can see. The LV contour is the answer here.
        for value, colour, width, style in ((2, "#ff7f0e", 2.0, "-"), (3, "#d62728", 1.1, "-")):
            binary = (mask == value).astype(float)
            if binary.any():
                ax.contour(binary, levels=[0.5], colors=[colour], linewidths=width, linestyles=style)
        ax.set_title(f"{sample['pid'].replace('patient', 'p')} · {sample['group']}", fontsize=8)
        ax.set_xticks([])
        ax.set_yticks([])

    for ax in axes[n:]:
        ax.axis("off")

    fig.suptitle(
        "Papillary muscles: inside the LV contour (counted as blood) or outside it? "
        "Mid-ventricular ED slice, red = LV, orange = MYO",
        fontsize=9,
    )
    fig.tight_layout(rect=(0, 0, 1, 0.93))
    fig.savefig(out_path)
    plt.close(fig)
    return out_path
