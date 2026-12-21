"""Check splits/acdc_v1.json: 5 folds x 20 patients, 4 per class per fold, 0 overlaps, 0 test ids.

Group labels are resolved from whichever source is present, in this order:

1. the raw ACDC `Info.cfg` files, if `HEARTTWIN_DATA` actually holds them;
2. the **prepared cache**, which stores each patient's group -- this is the source on Colab,
   where the raw 2.3 GB dataset is deliberately absent, and it is arguably the better one,
   since the cache is what training read;
3. nothing -- the class-balance check is then **skipped and said to be skipped**, and the
   structural checks (fold sizes, overlaps, test ids, duplicate validation membership) still run,
   because none of them needs a group label.

Before 2026-12-15 this module required source 1 and died with `FileNotFoundError` anywhere else,
which silently cost the fold-0 Colab run its independent splits check.
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

import numpy as np

from hearttwin.io.acdc import parse_info_cfg
from hearttwin.seg.preprocess import cache_dir
from hearttwin.splits.make_splits import TEST_IDS, TRAIN_IDS

OUT = Path(__file__).resolve().parents[3] / "splits" / "acdc_v1.json"


def groups_from_raw() -> dict[str, str] | None:
    """Group per patient from the raw ACDC Info.cfg, or None if the dataset is not there."""
    raw = os.environ.get("HEARTTWIN_DATA")
    if not raw:
        return None
    root = Path(raw)
    try:
        return {p: parse_info_cfg(root / "training" / p / "Info.cfg")["Group"] for p in TRAIN_IDS}
    except (FileNotFoundError, NotADirectoryError, KeyError):
        return None


def groups_from_cache() -> dict[str, str] | None:
    """Group per patient from the prepared cache, or None if it is incomplete."""
    directory = cache_dir()
    if not directory.is_dir():
        return None
    found: dict[str, str] = {}
    for pid in TRAIN_IDS:
        path = directory / f"{pid}.npz"
        if not path.exists():
            return None
        with np.load(path, allow_pickle=True) as handle:
            if "group" not in handle:
                return None
            found[pid] = str(handle["group"])
    return found


def main() -> int:
    spec = json.loads(OUT.read_text(encoding="utf-8"))
    groups = groups_from_raw()
    source = "raw ACDC Info.cfg"
    if groups is None:
        groups = groups_from_cache()
        source = "prepared cache"
    if groups is None:
        source = "unavailable"

    errors = []
    seen = []
    for k, fold in enumerate(spec["folds"]):
        val = fold["val"]
        if len(val) != 20:
            errors.append(f"fold {k}: {len(val)} patients")
        if groups is not None:
            counts: dict[str, int] = {}
            for pid in val:
                counts[groups[pid]] = counts.get(groups[pid], 0) + 1
            if any(v != 4 for v in counts.values()):
                errors.append(f"fold {k}: per-class counts {counts}")
        if set(fold["train"]) & set(val):
            errors.append(f"fold {k}: train/val overlap")
        seen += val
        if set(val) & set(TEST_IDS) or set(fold["train"]) & set(TEST_IDS):
            errors.append(f"fold {k}: test id present")
    if len(seen) != len(set(seen)):
        errors.append("a patient is in two validation folds")

    print(f"{len(spec['folds'])} folds, {len(set(seen))} patients in validation, errors: {len(errors)}")
    if groups is None:
        print("  class balance: SKIPPED -- no group labels (no raw ACDC, no prepared cache).")
        print("  structural checks ran: fold sizes, train/val overlap, test ids, duplicate validation.")
    else:
        print(f"  class balance: checked, groups from the {source}")
    for e in errors:
        print("  " + e)
    return 0 if not errors else 1


if __name__ == "__main__":
    sys.exit(main())
