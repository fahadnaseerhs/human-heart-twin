"""Loader-level leakage assertion (S0-25).

A patient may be loaded only if the splits file puts it where the loader says it belongs:
training patients appear in exactly one validation fold and in the other training lists;
test patients appear in no training or validation list.
"""

from __future__ import annotations

import json
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
SPLITS_FILE = REPO / "splits" / "acdc_v1.json"


class LeakageError(AssertionError):
    pass


def load_spec(path: Path = SPLITS_FILE) -> dict | None:
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None


def assert_not_leaked(pid: str, split: str, spec: dict) -> None:
    """Raise LeakageError if pid is used in a way the splits file forbids."""
    train_lists = [set(f["train"]) for f in spec["folds"]]
    val_lists = [set(f["val"]) for f in spec["folds"]]
    test = set(spec["test"])
    in_val = sum(pid in v for v in val_lists)
    in_any_train = any(pid in t for t in train_lists)
    if split == "test":
        if pid not in test:
            raise LeakageError(f"{pid} is loaded as test but is not in the test list")
        if in_val or in_any_train:
            raise LeakageError(f"test patient {pid} appears in a training or validation list")
    elif split == "train":
        if pid in test:
            raise LeakageError(f"{pid} is loaded as training but is in the test list")
        if in_val != 1:
            raise LeakageError(f"{pid} is in {in_val} validation folds; expected exactly 1")
    else:
        raise LeakageError(f"unknown split {split!r}")
