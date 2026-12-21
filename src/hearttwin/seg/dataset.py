"""The 2D slice dataset for the segmentation U-Net (M2-T1, S2-01 / S2-04 / S2-07).

One item is one short-axis slice from one phase (ED or ES) of one patient.
The patient list comes from `splits/acdc_v1.json` and from nowhere else, and
every id is checked against the fold's own list before it can be read: that
assertion is the whole leakage defence at the data layer (S2-07).

Empty slices (no heart) are kept at their natural rate. They are what teaches
the network to predict nothing at the base and the apex, where most of the
clinically important volume error comes from.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Literal

import numpy as np
import torch
from torch.utils.data import Dataset

from hearttwin.seg.preprocess import (
    DEFAULT_TARGET_SPACING,
    PreparedPatient,
    crop_or_pad_2d,
    foreground_extent,
    load_prepared,
    pad_to_multiple_2d,
)

REPO = Path(__file__).resolve().parents[3]
SPLITS_FILE = REPO / "splits" / "acdc_v1.json"

PHASES: tuple[str, str] = ("ED", "ES")
Part = Literal["train", "val"]


class SplitViolation(AssertionError):
    """A patient was asked for from the wrong side of the fold."""


def load_splits(path: Path = SPLITS_FILE) -> dict:
    if not Path(path).exists():
        raise FileNotFoundError(
            f"{path} not found. Run `python -m hearttwin.splits.make_splits` first (M0-T4)."
        )
    return json.loads(Path(path).read_text(encoding="utf-8"))


def fold_pids(fold: int, part: Part, spec: dict | None = None) -> list[str]:
    """The patient ids of one side of one fold, in the order the splits file lists them."""
    spec = spec or load_splits()
    folds = spec["folds"]
    if not 0 <= fold < len(folds):
        raise ValueError(f"fold {fold} is outside 0..{len(folds) - 1}")
    if part not in ("train", "val"):
        raise ValueError(f"part must be 'train' or 'val', got {part!r}")
    return list(folds[fold][part])


class SliceDataset(Dataset):
    """2D slices of the ED and ES frames of one fold's patients.

    Items are dicts:
        image  (1, H, W) float32, z-scored
        label  (1, H, W) int64 in {0, 1, 2, 3}
        pid    str
        phase  "ED" | "ES"
        z      int, the slice index in the volume

    `part="train"` returns `patch` x `patch` crops with a random offset of up
    to `jitter` pixels. `part="val"` returns the **whole** slice padded up to a
    multiple of 32, so a validation crop can never cut off part of the heart
    and bias the Dice (spec section 1; set `full_slice=False` to force fixed-size
    validation crops for a quick batched check).
    """

    def __init__(
        self,
        fold: int,
        part: Part,
        root: str | Path,
        transforms=None,
        patch: int = 224,
        jitter: int = 16,
        target_spacing: float = DEFAULT_TARGET_SPACING,
        cache_root: Path | None = None,
        pids: list[str] | None = None,
        full_slice: bool | None = None,
        pad_multiple: int = 32,
        use_cache: bool = True,
    ) -> None:
        self.fold = int(fold)
        self.part: Part = part
        self.root = Path(root)
        self.transforms = transforms
        self.patch = int(patch)
        self.jitter = int(jitter) if part == "train" else 0
        self.target_spacing = float(target_spacing)
        self.cache_root = None if cache_root is None else Path(cache_root)
        self.pad_multiple = int(pad_multiple)
        self.use_cache = use_cache
        self.full_slice = (part == "val") if full_slice is None else bool(full_slice)

        self.spec = load_splits()
        self.allowed = fold_pids(self.fold, self.part, self.spec)
        self.pids = list(pids) if pids is not None else list(self.allowed)
        self._assert_no_leakage()

        self._prepared: dict[str, PreparedPatient] = {}
        self.index: list[tuple[str, str, int]] = []
        self.oversized: list[str] = []
        self._build_index()

    # ---- leakage (S2-07) ------------------------------------------------

    def _assert_no_leakage(self) -> None:
        """Every requested id must be on this fold's list for this part.

        Checked against the splits file, not against a folder name or an id
        range, and checked once at construction so a training run cannot start
        with a validation patient in it.
        """
        allowed = set(self.allowed)
        offenders = [pid for pid in self.pids if pid not in allowed]
        if offenders:
            other = "val" if self.part == "train" else "train"
            other_set = set(fold_pids(self.fold, other, self.spec))
            test_set = set(self.spec.get("test", []))
            detail = []
            for pid in offenders:
                if pid in other_set:
                    detail.append(f"{pid} is in fold {self.fold}'s {other} list")
                elif pid in test_set:
                    detail.append(f"{pid} is a TEST patient")
                else:
                    detail.append(f"{pid} is not in the splits file at all")
            raise SplitViolation(
                f"{len(offenders)} patient(s) refused by the fold {self.fold} '{self.part}' dataset: "
                + "; ".join(detail)
            )

    # ---- index ----------------------------------------------------------

    def _get_prepared(self, pid: str) -> PreparedPatient:
        if pid not in self._prepared:
            if pid not in set(self.allowed):  # belt and braces: also checked on every read
                raise SplitViolation(f"{pid} is not in fold {self.fold}'s {self.part} list")
            self._prepared[pid] = load_prepared(
                pid, self.root, self.target_spacing, self.cache_root, use_cache=self.use_cache
            )
        return self._prepared[pid]

    def _build_index(self) -> None:
        for pid in self.pids:
            prepared = self._get_prepared(pid)
            for phase in PHASES:
                mask = prepared.mask_ed if phase == "ED" else prepared.mask_es
                if mask is None:
                    continue
                for z in range(mask.shape[0]):
                    self.index.append((pid, phase, z))
                h, w = foreground_extent(mask)
                if max(h, w) > self.patch:
                    self.oversized.append(f"{pid}/{phase} ({h}x{w} px > {self.patch})")

    # ---- items -----------------------------------------------------------

    def __len__(self) -> int:
        return len(self.index)

    def _arrays(self, pid: str, phase: str, z: int) -> tuple[np.ndarray, np.ndarray]:
        prepared = self._get_prepared(pid)
        image = prepared.image_ed if phase == "ED" else prepared.image_es
        mask = prepared.mask_ed if phase == "ED" else prepared.mask_es
        label = np.zeros(image.shape[1:], dtype=np.uint8) if mask is None else mask[z]
        return np.asarray(image[z], dtype=np.float32), np.asarray(label, dtype=np.uint8)

    def __getitem__(self, i: int) -> dict:
        pid, phase, z = self.index[i]
        image, label = self._arrays(pid, phase, z)

        if self.full_slice:
            image, _ = pad_to_multiple_2d(image, self.pad_multiple, pad_value=0.0)
            label, _ = pad_to_multiple_2d(label, self.pad_multiple, pad_value=0)
        else:
            offset = (0, 0)
            if self.jitter:
                offset = (
                    int(np.random.randint(-self.jitter, self.jitter + 1)),
                    int(np.random.randint(-self.jitter, self.jitter + 1)),
                )
            image = crop_or_pad_2d(image, self.patch, offset, pad_value=0.0)
            label = crop_or_pad_2d(label, self.patch, offset, pad_value=0)

        item = {"image": image[None].astype(np.float32), "label": label[None].astype(np.uint8)}
        if self.transforms is not None:
            item = self.transforms(item)

        image_t = torch.as_tensor(np.ascontiguousarray(np.asarray(item["image"], dtype=np.float32)))
        label_arr = np.rint(np.asarray(item["label"], dtype=np.float32)).astype(np.int64)
        label_arr = np.clip(label_arr, 0, 3)
        label_t = torch.as_tensor(np.ascontiguousarray(label_arr))
        return {"image": image_t, "label": label_t, "pid": pid, "phase": phase, "z": int(z)}

    # ---- statistics (S2-01, AC-2) ---------------------------------------

    def stats(self):
        """Per-slice table: patient, group, phase, slice index, which labels are present."""
        import pandas as pd

        rows = []
        for pid, phase, z in self.index:
            prepared = self._get_prepared(pid)
            mask = prepared.mask_ed if phase == "ED" else prepared.mask_es
            present = set(np.unique(mask[z]).tolist()) if mask is not None else {0}
            rows.append(
                {
                    "pid": pid,
                    "group": prepared.group,
                    "phase": phase,
                    "z": z,
                    "n_slices": prepared.n_slices,
                    "empty": present <= {0},
                    "has_rv": 1 in present,
                    "has_myo": 2 in present,
                    "has_lv": 3 in present,
                }
            )
        return pd.DataFrame(rows)


def stats(fold: int, root: str | Path, target_spacing: float = DEFAULT_TARGET_SPACING):
    """Slice statistics for both sides of one fold (M2-T1 AC-2)."""
    import pandas as pd

    frames = []
    for part in ("train", "val"):
        dataset = SliceDataset(fold=fold, part=part, root=root, target_spacing=target_spacing)
        frame = dataset.stats()
        frame["part"] = part
        frames.append(frame)
    return pd.concat(frames, ignore_index=True)


def print_stats(fold: int, root: str | Path, target_spacing: float = DEFAULT_TARGET_SPACING) -> None:
    df = stats(fold, root, target_spacing)

    print(f"Fold {fold}, in-plane spacing {target_spacing} mm")
    print()
    for part in ("train", "val"):
        chunk = df[df["part"] == part]
        n_patients = chunk["pid"].nunique()
        print(f"{part}: {n_patients} patients, {len(chunk)} slices ({len(chunk) // 2} per phase)")
        print(f"  empty-slice rate: {chunk['empty'].mean():.1%} ({int(chunk['empty'].sum())} slices)")
        for label, column in (("RV", "has_rv"), ("MYO", "has_myo"), ("LV", "has_lv")):
            print(f"  slices containing {label:<3}: {int(chunk[column].sum()):5d} ({chunk[column].mean():.1%})")
        print("  slices per phase: " + ", ".join(f"{p} {int((chunk['phase'] == p).sum())}" for p in PHASES))
        by_group = chunk.groupby("group").size().sort_index()
        print("  slices per class: " + ", ".join(f"{g} {n}" for g, n in by_group.items()))
        print()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Slice dataset statistics (M2-T1 AC-2).")
    parser.add_argument("--fold", type=int, default=0)
    parser.add_argument("--stats", action="store_true", help="print the slice statistics (the default)")
    parser.add_argument("--csv", default=None, help="also write the per-slice table to this path")
    parser.add_argument("--data-root", default=None, help="defaults to $HEARTTWIN_DATA")
    parser.add_argument("--target-spacing", type=float, default=DEFAULT_TARGET_SPACING)
    args = parser.parse_args(argv)

    from hearttwin.cli import resolve_data_root

    root = resolve_data_root(args.data_root)
    print_stats(args.fold, root, args.target_spacing)
    if args.csv:
        path = Path(args.csv)
        path.parent.mkdir(parents=True, exist_ok=True)
        stats(args.fold, root, args.target_spacing).to_csv(path, index=False)
        print(f"per-slice table -> {path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())


def cache_report(
    fold: int,
    target_spacing: float = DEFAULT_TARGET_SPACING,
    cache_root: Path | None = None,
) -> dict:
    """Which of a fold's patients are already prepared on disk, and which are missing.

    The preflight for a run that has only the prepared cache and no raw ACDC --
    the Colab case. Without it, a missing patient surfaces hours later as a
    `FileNotFoundError` on an `Info.cfg` that was never uploaded, which looks
    like a code bug rather than an incomplete upload.
    """
    from hearttwin.seg.preprocess import CACHE_ROOT, cache_dir

    directory = cache_dir(target_spacing, CACHE_ROOT if cache_root is None else cache_root)
    spec = load_splits()
    out: dict = {"cache_dir": str(directory), "fold": fold, "target_spacing": target_spacing, "parts": {}}
    complete = True
    for part in ("train", "val"):
        pids = fold_pids(fold, part, spec)
        missing = [pid for pid in pids if not (directory / f"{pid}.npz").exists()]
        out["parts"][part] = {"expected": len(pids), "present": len(pids) - len(missing), "missing": missing}
        complete = complete and not missing
    out["complete"] = complete
    return out


def print_cache_report(
    fold: int,
    target_spacing: float = DEFAULT_TARGET_SPACING,
    cache_root: Path | None = None,
) -> bool:
    report = cache_report(fold, target_spacing, cache_root)
    print(f"Prepared cache: {report['cache_dir']}")
    print(f"Fold {fold}, target spacing {target_spacing} mm")
    for part, info in report["parts"].items():
        mark = "OK " if not info["missing"] else "!! "
        print(f"  {mark}{part}: {info['present']}/{info['expected']} patients prepared")
        if info["missing"]:
            shown = ", ".join(info["missing"][:10])
            more = f" (+{len(info['missing']) - 10} more)" if len(info["missing"]) > 10 else ""
            print(f"      missing: {shown}{more}")
    if report["complete"]:
        print("Cache is complete for this fold: training can run without the raw ACDC data.")
    else:
        print("Cache is INCOMPLETE. Either upload the missing .npz files, or point --data-root")
        print("at the raw ACDC folder so the missing patients can be prepared.")
    return bool(report["complete"])
