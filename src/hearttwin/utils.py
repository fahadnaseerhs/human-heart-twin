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
    """Return (7-char commit, dirty flag) for the repo this package lives in."""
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
        return "unknown", True
    return commit, dirty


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
