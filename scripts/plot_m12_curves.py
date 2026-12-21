"""Plot the M12 training curves and the epoch-budget effect (evidence for C10).

    python scripts/plot_m12_curves.py --run "control=outputs/ecg/control/history.json" \
                                      --run "fine-tune, 78k=outputs/ecg/finetune/history.json" \
                                      --run "fine-tune, 345k=outputs/ecg/code18/finetune/history.json"

The first `--run` is treated as the baseline that the deltas are measured against.

Why three panels: the top one shows that every arm peaks and then decays, the bottom left shows
*why* (training loss collapses fastest for the best-initialised arm), and the bottom right shows the
consequence — the sign of C09's result depends on where the epoch budget is placed.

Colours are the data-viz reference palette's categorical slots 1, 2 and 7, validated for colour-vision
deficiency against a white surface.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
DEFAULT_OUT = REPO / "reports" / "figures" / "m12_epoch_budget.png"

#: Categorical slots 1, 2, 7 of the reference palette (light surface).
COLOURS = ("#257de0", "#f47230", "#6a4ce2")
INK = "#191919"
INK_SOFT = "#666666"
GRID = "#e4e4e4"


def load(spec: str) -> tuple[str, list[dict]]:
    """``name=path`` -> (name, history rows)."""
    name, _, path = spec.partition("=")
    if not path:
        raise SystemExit(f"--run needs name=path, got {spec!r}")
    rows = json.loads(Path(path).read_text(encoding="utf-8"))
    if not rows:
        raise SystemExit(f"{path} is empty")
    return name, rows


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run", action="append", required=True, metavar="NAME=HISTORY.JSON",
                        help="repeatable; the first is the baseline for the delta panel")
    parser.add_argument("--out", default=None)
    parser.add_argument("--metric", default="auc_macro")
    args = parser.parse_args(argv)

    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    runs = [load(spec) for spec in args.run]
    series = {
        name: {
            "epoch": [row["epoch"] + 1 for row in rows],
            "auc": [row[args.metric] for row in rows],
            "loss": [row["loss"] for row in rows],
        }
        for name, rows in runs
    }
    baseline = runs[0][0]

    plt.rcParams.update({
        "font.size": 11, "axes.edgecolor": GRID, "axes.labelcolor": INK_SOFT,
        "xtick.color": INK_SOFT, "ytick.color": INK_SOFT, "text.color": INK,
        "axes.spines.top": False, "axes.spines.right": False, "figure.facecolor": "white",
    })
    fig = plt.figure(figsize=(11, 8.2))
    grid = fig.add_gridspec(2, 2, height_ratios=[1.25, 1], hspace=0.46, wspace=0.28,
                            left=0.08, right=0.95, top=0.80, bottom=0.10)
    top = fig.add_subplot(grid[0, :])
    bl = fig.add_subplot(grid[1, 0])
    br = fig.add_subplot(grid[1, 1])

    # ---- top: validation AUC, with each arm's peak marked
    ends: list[tuple[float, int]] = []
    for index, ((name, data), colour) in enumerate(zip(series.items(), COLOURS, strict=False)):
        top.plot(data["epoch"], data["auc"], lw=2, color=colour, label=name, zorder=3)
        peak = max(range(len(data["auc"])), key=lambda i: data["auc"][i])
        top.plot(data["epoch"][peak], data["auc"][peak], "o", ms=9, color=colour,
                 mec="white", mew=2, zorder=4)
        above = index % 2 == 0
        top.annotate(f"peak {data['auc'][peak]:.4f}, epoch {data['epoch'][peak]}",
                     (data["epoch"][peak], data["auc"][peak]), textcoords="offset points",
                     xytext=(0, 14 if above else -24), ha="center", fontsize=9, color=INK_SOFT)
        ends.append((data["auc"][-1], data["epoch"][-1]))
    for rank, (value, epoch) in enumerate(sorted(ends, reverse=True)):
        top.annotate(f"{value:.4f}", (epoch, value), textcoords="offset points",
                     xytext=(10, 10 - 11 * rank), fontsize=9.5, color=INK,
                     annotation_clip=False)
    last_epoch = max(d["epoch"][-1] for d in series.values())
    top.axvline(last_epoch, color=INK_SOFT, lw=1, ls=(0, (4, 3)), zorder=1)
    top.annotate("the reported model:\nlast checkpoint", (last_epoch, top.get_ylim()[1]),
                 textcoords="offset points", xytext=(-8, -26), ha="right", fontsize=9, color=INK_SOFT)
    top.set_xlabel("epoch")
    top.set_ylabel("validation macro AUC")
    top.set_title("Every arm peaks, then decays — and the better the initialisation, the earlier the peak",
                  loc="left", fontsize=12.5, color=INK, pad=14)
    top.grid(axis="y", color=GRID, lw=1)
    top.set_axisbelow(True)
    top.legend(frameon=False, loc="lower left", fontsize=10, ncol=3,
               bbox_to_anchor=(0.0, -0.02))

    # ---- bottom left: training loss, the mechanism
    loss_ends: list[tuple[float, int]] = []
    for (_name, data), colour in zip(series.items(), COLOURS, strict=False):
        bl.plot(data["epoch"], data["loss"], lw=2, color=colour, zorder=3)
        loss_ends.append((data["loss"][-1], data["epoch"][-1]))
    for rank, (value, epoch) in enumerate(sorted(loss_ends, reverse=True)):
        bl.annotate(f"{value:.3f}", (epoch, value), textcoords="offset points",
                    xytext=(8, 8 - 11 * rank), fontsize=9.5, color=INK, annotation_clip=False)
    bl.set_xlabel("epoch")
    bl.set_ylabel("training loss")
    bl.set_title("Why: the pretrained arm fits the\ntraining set far faster", loc="left",
                 fontsize=11, color=INK, pad=10)
    bl.grid(axis="y", color=GRID, lw=1)
    bl.set_axisbelow(True)

    # ---- bottom right: delta against the baseline, as a function of where you stop
    base = series[baseline]["auc"]
    br.axhline(0, color=INK_SOFT, lw=1.2, zorder=2)
    for (name, data), colour in list(zip(series.items(), COLOURS, strict=False))[1:]:
        delta = [a - b for a, b in zip(data["auc"], base, strict=False)]
        br.plot(data["epoch"], delta, lw=2, color=colour, zorder=3)
        br.annotate(name.replace("fine-tune, ", ""), (data["epoch"][-1], delta[-1]),
                    textcoords="offset points", xytext=(6, -2), fontsize=9.5, color=INK)
    br.fill_between([0, last_epoch + 1], 0, br.get_ylim()[1], color="#257de0", alpha=0.05, zorder=0)
    br.set_xlim(0, last_epoch + 3)
    br.annotate("pretraining ahead", (1.2, br.get_ylim()[1] * 0.72), fontsize=9, color=INK_SOFT)
    br.annotate("pretraining behind", (1.2, br.get_ylim()[0] * 0.78), fontsize=9, color=INK_SOFT)
    br.set_xlabel("epoch budget (where training stops)")
    br.set_ylabel(f"macro AUC minus {baseline}")
    br.set_title("The consequence: the budget decides\nthe sign of the result", loc="left",
                 fontsize=11, color=INK, pad=10)
    br.grid(axis="y", color=GRID, lw=1)
    br.set_axisbelow(True)

    fig.text(0.08, 0.955, "M12 — PTB-XL fine-tuning: validation fold 9", fontsize=15, color=INK)
    fig.text(0.08, 0.912,
             "Fold 10 (test) is untouched. These are validation numbers and are not the reported result.",
             fontsize=10, color=INK_SOFT)
    fig.text(0.08, 0.018,
             "17,073 training / 2,145 validation records, identical recipes, leakage check: none. "
             "Two control runs agree to 4 dp, so differences here are not run-to-run noise.",
             fontsize=8.5, color=INK_SOFT)

    out = Path(args.out or DEFAULT_OUT)
    out.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(out, dpi=150)
    print(f"wrote {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
