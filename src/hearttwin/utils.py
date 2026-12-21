"""Reproducibility helpers: seeding and run tracking (MLflow, local file store)."""

from __future__ import annotations

import os
import random
import subprocess
from pathlib import Path

import numpy as np

REPO = Path(__file__).resolve().parents[2]


def seed_everything(seed: int) -> None:
    random.seed(seed)
    np.random.seed(seed)
    os.environ["PYTHONHASHSEED"] = str(seed)
    try:
        import torch

        torch.manual_seed(seed)
        torch.cuda.manual_seed_all(seed)
    except ImportError:  # torch is a declared dependency; this keeps the helper usable without it
        pass


def git_state() -> tuple[str, bool]:
    """Return (7-char commit, dirty flag) for the repo this package lives in.

    On Colab there is no `.git`: the code arrives as the zip `pack_for_colab.py` builds, so
    `git rev-parse` fails and every run would otherwise be stamped `commit unknown, dirty True`.
    That is the one fact a published result cannot be missing -- "a run whose commit does not
    describe its code cannot be cited" is the rule `hearttwin ecg import-run` enforces.

    So when git is unavailable, the bundle's own `COLAB_MANIFEST.json` is read instead: it
    records the commit and the dirty flag of the checkout the archive was built from. The
    archive is the code that ran, so this is provenance, not a guess (2026-12-08).
    """
    try:
        commit = subprocess.run(
            ["git", "rev-parse", "--short=7", "HEAD"], cwd=REPO, capture_output=True, text=True, check=True
        ).stdout.strip()
        dirty = bool(
            subprocess.run(
                ["git", "status", "--porcelain"], cwd=REPO, capture_output=True, text=True, check=True
            ).stdout.strip()
        )
    except (OSError, subprocess.CalledProcessError):
        return manifest_state()
    return commit, dirty


def manifest_state(repo: Path | None = None) -> tuple[str, bool]:
    """(commit, dirty) from a Colab bundle's COLAB_MANIFEST.json, or ('unknown', True).

    `dirty` stays True when the manifest says the tree was dirty, because the archive then does
    not describe the commit either.
    """
    import json

    path = Path(repo or REPO) / "COLAB_MANIFEST.json"
    if not path.exists():
        return "unknown", True
    try:
        manifest = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return "unknown", True
    commit = str(manifest.get("commit") or "unknown")
    if commit == "unknown" or not commit:
        return "unknown", True
    return commit, bool(manifest.get("dirty_working_tree", True))


def start_run(config: dict, experiment: str = "heart-twin", tracking_dir: str | Path | None = None):
    """Start an MLflow run that logs config, seed, commit and the dirty-tree flag (C02: MLflow, local)."""
    import mlflow

    db = Path(tracking_dir or REPO / "mlruns") / "mlflow.db"
    db.parent.mkdir(parents=True, exist_ok=True)
    uri = "sqlite:///" + db.resolve().as_posix()
    mlflow.set_tracking_uri(uri)
    mlflow.set_experiment(experiment)
    run = mlflow.start_run()
    commit, dirty = git_state()
    mlflow.set_tags({"git.commit": commit, "git.dirty": str(dirty)})
    mlflow.log_params({k: str(v) for k, v in config.items()})
    if "seed" in config:
        mlflow.log_param("seed", config["seed"])
    return run
