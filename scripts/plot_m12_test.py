"""Plot the M12 fold-10 evidence: reliability, and validation-vs-test paired deltas.

    python scripts/plot_m12_test.py

Two figures, each answering one question a reader will ask.

`m12_test_reliability.png` -- *can the number on screen be read as a probability?* A reliability
diagram per model for the MI label, with the Brier score. The diagonal is perfect calibration;
below it means the model is overconfident.

`m12_test_deltas.png` -- *did the validation finding replicate?* Per-label paired deltas with their
bootstrap CIs, validation beside test. Validation chose each arm's epoch (C10), so it is
optimistically biased; the test fold is the clean read. Plotting them together is the honest way to
show that the MI loss replicates in direction and magnitude but not in significance.

Colours are the data-viz reference palette's categorical slots 1, 2 and 7, validated for
colour-vision deficiency against a white surface.
"""

from __future__ import annotations

import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402  (backend must be set first)

REPO = Path(__file__).resolve().parents[1]
TABLES = REPO / "reports" / "tables"
FIGS = REPO / "reports" / "figures"

COLOURS = ("#257de0", "#f47230", "#6a4ce2")
INK = "#191919"
INK_SOFT = "#666666"
GRID = "#e4e4e4"
LABELS = ("NORM", "MI", "STTC", "CD", "HYP")
ARMS = ("control", "pretrained_78k", "pretrained_345k")
PRETTY = {"control": "control", "pretrained_78k": "pretrained, 78k", "pretrained_345k": "pretrained, 345k"}


def _style(ax):
    ax.grid(alpha=0.35, color=GRID, lw=0.8)
    ax.set_axisbelow(True)
    for s in ("top", "right"):
        ax.spines[s].set_visible(False)
    for s in ("left", "bottom"):
        ax.spines[s].set_color(INK_SOFT)
    ax.tick_params(colors=INK_SOFT, labelsize=8)


def reliability(test: dict, out: Path) -> None:
    cal = test["calibration"]
    fig, axes = plt.subplots(1, 3, figsize=(12, 4.0), dpi=150, sharey=True)
    for ax, (arm, colour) in zip(axes, zip(ARMS, COLOURS, strict=True), strict=True):
        c = cal[arm]
        pred = [b["predicted"] for b in c["curve"]]
        obs = [b["observed"] for b in c["curve"]]
        n = [b["n"] for b in c["curve"]]
        ax.plot([0, 1], [0, 1], ls="--", lw=1.0, color=INK_SOFT, zorder=1)
        ax.plot(pred, obs, marker="o", ms=4, lw=1.6, color=colour, zorder=3)
        ax.scatter(pred, obs, s=[max(12, min(220, k / 3)) for k in n],
                   color=colour, alpha=0.28, zorder=2)
        ax.set_title(f"{PRETTY[arm]}\nBrier {c['brier']:.4f}", fontsize=9, color=INK)
        ax.set_xlabel("mean predicted probability", fontsize=8, color=INK_SOFT)
        ax.set_xlim(-0.02, 1.02)
        ax.set_ylim(-0.02, 1.02)
        _style(ax)
    axes[0].set_ylabel("observed frequency", fontsize=8, color=INK_SOFT)
    fig.suptitle("MI calibration on PTB-XL fold 10 (test, opened once) — every arm is overconfident",
                 fontsize=11, color=INK, y=1.01)
    fig.text(0.5, -0.03, "Marker area is the number of records in the bin. Below the diagonal = the model "
                         "claims more certainty than the outcomes justify.",
             ha="center", fontsize=8, color=INK_SOFT)
    fig.tight_layout()
    fig.savefig(out, bbox_inches="tight", facecolor="white")
    print("wrote", out)


def deltas(val: dict, test: dict, out: Path) -> None:
    fig, axes = plt.subplots(1, 2, figsize=(11, 4.2), dpi=150, sharex=True)
    for ax, arm, colour in zip(axes, ARMS[1:], COLOURS[1:], strict=True):
        for i, lab in enumerate(LABELS):
            for src, data, off, alpha, mark in (
                ("validation (post-selection)", val, +0.16, 0.45, "s"),
                ("test fold 10 (clean)", test, -0.16, 1.0, "o"),
            ):
                d = data["difference"][arm][lab]
                y = len(LABELS) - 1 - i + off
                lo, hi = d["ci"]
                ax.plot([lo, hi], [y, y], lw=2.2, color=colour, alpha=alpha,
                        solid_capstyle="round", zorder=2)
                ax.plot([d["delta_auc"]], [y], mark, ms=6, color=colour, alpha=alpha, zorder=3,
                        label=src if i == 0 else None)
        ax.axvline(0, color=INK, lw=1.0, zorder=1)
        ax.set_yticks(range(len(LABELS)))
        ax.set_yticklabels(list(reversed(LABELS)), fontsize=9, color=INK)
        ax.set_title(f"{PRETTY[arm]} minus control", fontsize=10, color=INK)
        ax.set_xlabel("Δ AUC (negative = pretraining is worse)", fontsize=8, color=INK_SOFT)
        _style(ax)
    axes[0].legend(fontsize=8, loc="lower left", frameon=False)
    fig.suptitle("C09's result on the test fold: the direction replicates, the significance does not",
                 fontsize=11, color=INK, y=1.00)
    fig.text(0.5, -0.04, "Bars are 95% patient-level bootstrap CIs on the paired difference (2,000 resamples). "
                         "Validation chose each arm's epoch under C10, so it is optimistically biased.",
             ha="center", fontsize=8, color=INK_SOFT)
    fig.tight_layout()
    fig.savefig(out, bbox_inches="tight", facecolor="white")
    print("wrote", out)


def main() -> None:
    test = json.loads((TABLES / "m12_ecg_test.json").read_text(encoding="utf-8"))
    val = json.loads((TABLES / "m12_ecg_val.json").read_text(encoding="utf-8"))
    assert test["split"] == "test" and val["split"] == "val"
    FIGS.mkdir(parents=True, exist_ok=True)
    reliability(test, FIGS / "m12_test_reliability.png")
    deltas(val, test, FIGS / "m12_test_deltas.png")


if __name__ == "__main__":
    main()
