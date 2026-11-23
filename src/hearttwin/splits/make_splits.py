"""Write splits/acdc_v1.json: 5 stratified folds over the 100 training patients, seed 0.

Refuses to run unless all 100 training patients with a Group are present, because a fold
built from a partial cohort is not the acdc_v1 split. The file is written once and committed.
"""

from __future__ import annotations

import json
import os
import random
import sys
from pathlib import Path

from hearttwin.io.acdc import parse_info_cfg

SEED = 0
FOLDS = 5
TRAIN_IDS = [f"patient{i:03d}" for i in range(1, 101)]
TEST_IDS = [f"patient{i:03d}" for i in range(101, 151)]
OUT = Path(__file__).resolve().parents[3] / "splits" / "acdc_v1.json"


def train_groups(root: Path) -> dict[str, str]:
    groups = {}
    for pid in TRAIN_IDS:
        cfg = root / "training" / pid / "Info.cfg"
        if cfg.exists():
            groups[pid] = parse_info_cfg(cfg)["Group"]
    return groups


def make(groups: dict[str, str]) -> dict:
    rng = random.Random(SEED)
    by_class: dict[str, list[str]] = {}
    for pid in TRAIN_IDS:
        by_class.setdefault(groups[pid], []).append(pid)
    folds = [[] for _ in range(FOLDS)]
    for cls in sorted(by_class):
        ids = sorted(by_class[cls])
        rng.shuffle(ids)
        for i, pid in enumerate(ids):
            folds[i % FOLDS].append(pid)
    out = {"version": "acdc_v1", "seed": SEED, "folds": [], "test": TEST_IDS}
    for k in range(FOLDS):
        val = sorted(folds[k])
        train = sorted(p for j in range(FOLDS) if j != k for p in folds[j])
        out["folds"].append({"val": val, "train": train})
    return out


def main() -> int:
    root = Path(os.environ["HEARTTWIN_DATA"])
    groups = train_groups(root)
    if len(groups) != len(TRAIN_IDS):
        print(f"blocked: {len(groups)}/100 training patients have Info.cfg; refusing a partial split")
        return 2
    if OUT.exists():
        print(f"{OUT} exists; splits are never regenerated")
        return 1
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(make(groups), indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"wrote {OUT}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
