"""Augmentation preview for the data pipeline (M2-T1, S2-06).

The Researcher checks this image by eye: if the contours still sit on the
anatomy after augmentation, image and mask are being transformed together. A
mask that has drifted off the myocardium here is the single cheapest bug to
catch before spending GPU hours.
"""

from __future__ import annotations

from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402

from hearttwin.seg.dataset import SliceDataset  # noqa: E402
from hearttwin.seg.preprocess import DEFAULT_TARGET_SPACING  # noqa: E402
from hearttwin.seg.transforms import train_transforms  # noqa: E402

#: Contour colours, matching the ACDC label order.
STRUCTURE_COLOURS = {1: "#2ca02c", 2: "#ff7f0e", 3: "#d62728"}
STRUCTURE_NAMES = {1: "RV", 2: "MYO", 3: "LV"}


def draw_contours(ax, label: np.ndarray) -> None:
    """Outline each structure, rather than shading it, so the image stays visible."""
    for value, colour in STRUCTURE_COLOURS.items():
        binary = (label == value).astype(float)
        if binary.any():
            ax.contour(binary, levels=[0.5], colors=[colour], linewidths=0.9)


def augmentation_preview(
    fold: int,
    root: str | Path,
    out_path: str | Path,
    n: int = 16,
    seed: int = 0,
    patch: int = 224,
    target_spacing: float = DEFAULT_TARGET_SPACING,
) -> Path:
    """Grid of `n` augmented image/mask pairs from the fold's training slices."""
    out_path = Path(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    dataset = SliceDataset(
        fold=fold,
        part="train",
        root=root,
        transforms=train_transforms(patch=patch, seed=seed),
        patch=patch,
        full_slice=False,
        target_spacing=target_spacing,
    )

    rng = np.random.default_rng(seed)
    np.random.seed(seed)  # the dataset's crop jitter uses the global stream

    # Prefer slices that actually contain heart; an empty slice shows nothing useful here.
    non_empty = [
        i
        for i, (pid, phase, z) in enumerate(dataset.index)
        if (
            (m := (dataset._get_prepared(pid).mask_ed if phase == "ED" else dataset._get_prepared(pid).mask_es))
            is not None
            and m[z].any()
        )
    ]
    pool = non_empty or list(range(len(dataset)))
    picks = rng.choice(pool, size=min(n, len(pool)), replace=False)

    cols = 4
    rows = int(np.ceil(len(picks) / cols))
    fig, axes = plt.subplots(rows, cols, figsize=(2.6 * cols, 2.75 * rows), dpi=150)
    axes = np.atleast_1d(axes).ravel()

    for ax, i in zip(axes, picks, strict=False):
        item = dataset[int(i)]
        image = np.asarray(item["image"])[0]
        label = np.asarray(item["label"])[0]
        ax.imshow(image, cmap="gray", interpolation="nearest")
        draw_contours(ax, label)
        present = [STRUCTURE_NAMES[v] for v in (1, 2, 3) if (label == v).any()]
        ax.set_title(
            f"{item['pid'].replace('patient', 'p')} {item['phase']} z{item['z']}\n{'+'.join(present) or 'empty'}",
            fontsize=7,
        )
        ax.set_xticks([])
        ax.set_yticks([])

    for ax in axes[len(picks) :]:
        ax.axis("off")

    handles = [
        plt.Line2D([], [], color=colour, lw=1.5, label=STRUCTURE_NAMES[value])
        for value, colour in STRUCTURE_COLOURS.items()
    ]
    fig.legend(handles=handles, loc="lower center", ncol=3, fontsize=8, frameon=False)
    fig.suptitle(
        f"Fold {fold} training slices after augmentation ({target_spacing} mm, {patch} px patch)",
        fontsize=10,
    )
    fig.tight_layout(rect=(0, 0.035, 1, 0.97))
    fig.savefig(out_path)
    plt.close(fig)
    return out_path
