"""Check splits/acdc_v1.json: 5 folds x 20 patients, 4 per class per fold, 0 overlaps, 0 test ids."""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

from hearttwin.io.acdc import parse_info_cfg
from hearttwin.splits.make_splits import TEST_IDS, TRAIN_IDS

OUT = Path(__file__).resolve().parents[3] / "splits" / "acdc_v1.json"


def main() -> int:
    spec = json.loads(OUT.read_text(encoding="utf-8"))
    root = Path(os.environ["HEARTTWIN_DATA"])
    groups = {p: parse_info_cfg(root / "training" / p / "Info.cfg")["Group"] for p in TRAIN_IDS}
    errors = []
    seen = []
    for k, fold in enumerate(spec["folds"]):
        val = fold["val"]
        if len(val) != 20:
            errors.append(f"fold {k}: {len(val)} patients")
        counts = {}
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
    for e in errors:
        print("  " + e)
    return 0 if not errors else 1


if __name__ == "__main__":
    sys.exit(main())
