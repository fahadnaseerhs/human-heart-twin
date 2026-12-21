"""Config loading, `--set` overrides and the learning-rate schedule.

These were written for M2 and now serve both arms, so they live here rather
than inside `hearttwin.seg.train`, which cannot be imported without the
segmentation stack (smp, monai). `hearttwin.seg.train` re-exports them, so
nothing that referred to them there has to change.
"""

from __future__ import annotations

import math
from pathlib import Path
from typing import Any

import yaml


def load_config(path: str | Path) -> dict[str, Any]:
    return yaml.safe_load(Path(path).read_text(encoding="utf-8")) or {}


def coerce(raw: str) -> Any:
    """Parse an override value the way the YAML file would, plus plain numbers.

    YAML 1.1 does not read `1e-5` as a float (it wants `1.0e-5`), so a
    `--set optim.lr 1e-5` would otherwise land in the config as the *string*
    "1e-5". That still works where the code calls `float()`, and silently does
    not where it does not. Parsing it here means an override and a config file
    value of the same number are the same object.
    """
    try:
        value = yaml.safe_load(raw)
    except yaml.YAMLError:
        value = raw
    if isinstance(value, str):
        try:
            return int(value)
        except ValueError:
            pass
        try:
            return float(value)
        except ValueError:
            pass
    return value


def _paths(cfg: dict[str, Any], prefix: str = "") -> set[str]:
    """Every dotted key that already exists in a config."""
    found: set[str] = set()
    for key, value in cfg.items():
        name = f"{prefix}{key}"
        found.add(name)
        if isinstance(value, dict):
            found |= _paths(value, f"{name}.")
    return found


def apply_overrides(cfg: dict[str, Any], overrides: dict[str, str] | None, strict: bool = True) -> dict[str, Any]:
    """Apply `--set key value` overrides. Dotted keys reach into nested blocks.

    With `strict`, a key that does not already exist in the config is an **error**, not a new
    entry. `--set epochs 1` looks right and is silently ignored, because the trainer reads
    `train.epochs`; the run then does its full 150 epochs while its author believes it did one
    (caught 2026-12-16, before it cost anyone a run). Overrides exist to change values that are
    already written down, so an unknown path is a typo every time.
    """
    known = _paths(cfg) if strict else set()
    for key, raw in (overrides or {}).items():
        if strict and key not in known:
            import difflib

            near = difflib.get_close_matches(key, sorted(known), n=3, cutoff=0.4)
            near = near or [p for p in sorted(known) if p.rsplit(".", 1)[-1] == key.rsplit(".", 1)[-1]][:3]
            hint = f" Did you mean {' or '.join(near)}?" if near else ""
            raise SystemExit(f"--set {key}: no such key in the config.{hint}")
        value = coerce(raw) if isinstance(raw, str) else raw
        node = cfg
        parts = key.split(".")
        for part in parts[:-1]:
            node = node.setdefault(part, {})
        node[parts[-1]] = value
    return cfg

def flatten(cfg: dict[str, Any], prefix: str = "") -> dict[str, Any]:
    flat: dict[str, Any] = {}
    for key, value in cfg.items():
        name = f"{prefix}{key}"
        if isinstance(value, dict):
            flat.update(flatten(value, f"{name}."))
        else:
            flat[name] = value
    return flat


def lr_at(
    step: int,
    steps_per_epoch: int,
    warmup_epochs: int,
    total_epochs: int,
    lr: float,
    min_lr: float,
) -> float:
    """Linear warm-up over `warmup_epochs`, then cosine decay to `min_lr`."""
    warmup_steps = max(1, warmup_epochs * steps_per_epoch)
    total_steps = max(warmup_steps + 1, total_epochs * steps_per_epoch)
    if step < warmup_steps:
        return lr * (step + 1) / warmup_steps
    progress = (step - warmup_steps) / max(1, total_steps - warmup_steps)
    progress = min(1.0, max(0.0, progress))
    return min_lr + 0.5 * (lr - min_lr) * (1.0 + math.cos(math.pi * progress))
