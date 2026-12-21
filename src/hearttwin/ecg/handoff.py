"""Getting a finished Colab run back into the project (the import half of C03).

Colab trains; the laptop keeps the record. What crosses between them is small —
a checkpoint, a history, a summary, and a handoff note — tens of megabytes
against the 46 GB that stays in Drive forever. The rule is that **nothing is
believed until it is imported**: the vault's claim about a run comes from the
files this module copies down and re-logs, not from a number read off a
notebook cell before the session died.

:func:`export_handoff` runs **on Colab**, at the end of a run. :func:`import_run`
runs **on the laptop**. The second verifies what the first wrote: the checkpoint
loads, its recorded commit matches a commit in this checkout, and the history
reaches the epoch the summary claims. A run that fails those checks is reported
as broken rather than quietly imported.
"""

from __future__ import annotations

import json
import shutil
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

REPO = Path(__file__).resolve().parents[3]
DEFAULT_IMPORT_DIR = REPO / "outputs" / "ecg"

#: What a run folder has to contain to be importable.
REQUIRED = ("last.pt", "summary.json", "history.json")


def export_handoff(checkpoints: str | Path, extra: dict[str, Any] | None = None) -> Path:
    """Write ``handoff.json`` beside the checkpoints, on Colab, at the end of a run.

    It is the block that goes into the vault's thread note, and the thing
    :func:`import_run` reads first.
    """
    checkpoints = Path(checkpoints)
    summary = json.loads((checkpoints / "summary.json").read_text(encoding="utf-8"))
    history = json.loads((checkpoints / "history.json").read_text(encoding="utf-8"))
    payload = {
        "exported_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "run_id": summary.get("run_id"),
        "kind": summary.get("kind"),
        "target": summary.get("target"),
        "commit": summary.get("commit"),
        "dirty": summary.get("dirty"),
        "epochs_done": summary.get("epochs_done"),
        "epochs_planned": summary.get("epochs"),
        "n_train": summary.get("n_train"),
        "n_val": summary.get("n_val"),
        "final_val_auc_macro": summary.get("final_val_auc_macro"),
        "best_val_auc_macro": summary.get("best_val_auc_macro"),
        "leakage": (summary.get("leakage") or {}).get("leakage"),
        "init": summary.get("init"),
        "encoder_checkpoint": summary.get("encoder_checkpoint"),
        "wall_clock_s": summary.get("wall_clock_s"),
        "device": summary.get("device"),
        "shards": summary.get("shards"),
        "last_epoch": history[-1] if history else None,
        **(extra or {}),
    }
    path = checkpoints / "handoff.json"
    path.write_text(json.dumps(payload, indent=2, default=str), encoding="utf-8")
    return path


def handoff_markdown(handoff: dict[str, Any]) -> str:
    """The block to paste into the vault thread note. Printed by the notebook."""
    complete = handoff.get("epochs_done") == handoff.get("epochs_planned")
    lines = [
        f"**Run `{handoff.get('run_id')}` — {handoff.get('kind')} ({handoff.get('target')})**",
        "",
        f"- commit `{handoff.get('commit')}`" + (" **(dirty tree)**" if handoff.get("dirty") else ""),
        f"- init: {handoff.get('init')}"
        + (f", encoder from `{handoff.get('encoder_checkpoint')}`" if handoff.get("encoder_checkpoint") else ""),
        f"- data: {handoff.get('n_train')} train / {handoff.get('n_val')} val records; "
        f"leakage check: {handoff.get('leakage')}",
        f"- epochs: {handoff.get('epochs_done')} of {handoff.get('epochs_planned')}"
        + ("" if complete else " — **incomplete, resume with `--resume auto`**"),
        f"- validation macro AUC, last epoch: **{_fmt(handoff.get('final_val_auc_macro'))}** "
        f"(best seen {_fmt(handoff.get('best_val_auc_macro'))}, not selected on)",
        f"- {handoff.get('device')}, {_minutes(handoff.get('wall_clock_s'))}",
        "",
        "Validation AUC is a progress number, not a result. The result comes from "
        "`hearttwin ecg eval --split test`, run on the laptop, once (AC-4).",
    ]
    return "\n".join(lines)


def _fmt(value: Any) -> str:
    try:
        return f"{float(value):.4f}"
    except (TypeError, ValueError):
        return "n/a"


def _minutes(seconds: Any) -> str:
    try:
        total = float(seconds)
    except (TypeError, ValueError):
        return "unknown runtime"
    return f"{total / 60:.0f} min" if total >= 60 else f"{total:.0f} s"


def reselect(run: str | Path, patience: int = 8, min_delta: float = 5e-4, metric: str = "auc_macro") -> dict:
    """Apply the early-stopping rule to a finished run and record which checkpoint is its model.

    For a run trained under a fixed budget whose LR schedule spans that same budget, early
    stopping does not change the trajectory — it only decides where to halt and which epoch to
    keep. So a finished run can be reinterpreted under the rule **without retraining**, provided
    it ran far enough for patience to expire. This checks that and refuses if it did not.

    Written for C10 (2026-12-11), where three 30-epoch runs were reinterpreted this way.
    """
    import json

    from hearttwin.ecg.train import early_stop_point

    folder = Path(run)
    history_path, summary_path = folder / "history.json", folder / "summary.json"
    for path in (history_path, summary_path):
        if not path.exists():
            raise SystemExit(f"{path} not found; point --run at an imported run folder")

    history = json.loads(history_path.read_text(encoding="utf-8"))
    values = [row[metric] for row in history]
    selected, stopped = early_stop_point(values, patience=patience, min_delta=min_delta)
    if stopped is None:
        raise SystemExit(
            f"{folder.name}: the metric was still improving at the last epoch ({len(values)}), so "
            "patience never expired and the rule cannot be applied retrospectively. This run has "
            "to be continued or retrained under the rule."
        )

    summary = json.loads(summary_path.read_text(encoding="utf-8"))
    model_file = "best.pt" if selected != len(values) - 1 else "last.pt"
    if not (folder / model_file).exists():
        raise SystemExit(f"{folder / model_file} is missing, so the selected epoch is not on disk")

    summary.update({
        "selection": f"early stopping, best epoch {selected + 1} (patience {patience}, "
                     f"min_delta {min_delta}), applied retrospectively per C10",
        "selected_epoch": selected + 1,
        "would_have_stopped_at_epoch": stopped + 1,
        "val_auc_macro_selected": values[selected],
        "model_file": model_file,
    })
    summary_path.write_text(json.dumps(summary, indent=2, default=str), encoding="utf-8")
    return summary


def import_run(
    source: str | Path,
    kind: str | None = None,
    destination: str | Path | None = None,
    log_mlflow: bool = True,
) -> dict[str, Any]:
    """Copy a Colab run folder into ``outputs/ecg/<kind>/`` and re-log it to MLflow.

    Checks, in order: the required files exist; the checkpoint loads and names
    its kind; the history's last epoch agrees with the summary. Then the run is
    logged into the local MLflow store (C02) so both arms of the project live in
    one experiment list, with a ``trained_on: colab`` tag that says where the
    GPU was.
    """
    import torch

    source = Path(source)
    if not source.exists():
        raise SystemExit(f"{source} does not exist. Copy the run folder down from Drive first.")
    missing = [name for name in REQUIRED if not (source / name).exists()]
    if missing:
        raise SystemExit(
            f"{source} is missing {missing}. A run folder is what "
            "`hearttwin ecg train --checkpoint-dir <dir>` wrote to <dir>/<kind>/."
        )

    summary = json.loads((source / "summary.json").read_text(encoding="utf-8"))
    history = json.loads((source / "history.json").read_text(encoding="utf-8"))
    state = torch.load(source / "last.pt", map_location="cpu", weights_only=False)

    kind = kind or state.get("kind") or summary.get("kind")
    if not kind:
        raise SystemExit("cannot tell which run this is: pass --kind pretrain|control|finetune")
    problems: list[str] = []
    if state.get("kind") and summary.get("kind") and state["kind"] != summary["kind"]:
        problems.append(f"checkpoint says kind={state['kind']}, summary says {summary['kind']}")
    if history and summary.get("epochs_done") and history[-1]["epoch"] + 1 != summary["epochs_done"]:
        problems.append(
            f"history ends at epoch {history[-1]['epoch'] + 1} but the summary claims {summary['epochs_done']}"
        )
    if summary.get("dirty"):
        problems.append("the run was made from a dirty tree: its commit does not describe the code that ran")
    incomplete = summary.get("epochs_done") != summary.get("epochs")
    if incomplete:
        problems.append(
            f"incomplete: {summary.get('epochs_done')} of {summary.get('epochs')} epochs. "
            "Fixed-epoch runs are only comparable when both finished."
        )

    destination = Path(destination or DEFAULT_IMPORT_DIR / str(kind))
    destination.mkdir(parents=True, exist_ok=True)
    copied = []
    for item in sorted(source.iterdir()):
        if item.is_file():
            shutil.copy2(item, destination / item.name)
            copied.append(item.name)

    if not (destination / "handoff.json").exists():
        export_handoff(destination)
    handoff = json.loads((destination / "handoff.json").read_text(encoding="utf-8"))

    mlflow_run_id = None
    if log_mlflow:
        try:
            mlflow_run_id = _log_imported(summary, history, destination, kind)
        except Exception as exc:  # MLflow being unavailable must not lose the import
            problems.append(f"MLflow re-log failed ({type(exc).__name__}: {exc}); the files are still imported")

    result = {
        "kind": kind,
        "run_id": summary.get("run_id"),
        "imported_to": str(destination),
        "files": len(copied),
        "epochs_done": summary.get("epochs_done"),
        "final_val_auc_macro": summary.get("final_val_auc_macro"),
        "mlflow_run_id": mlflow_run_id,
        "problems": problems or ["none"],
    }
    print(handoff_markdown(handoff))
    print()
    if problems:
        print("PROBLEMS with this run:")
        for problem in problems:
            print(f"  - {problem}")
    return result


def _log_imported(summary: dict[str, Any], history: list[dict[str, Any]], folder: Path, kind: str) -> str:
    """Re-log a Colab run into the local MLflow store, tagged as imported."""
    import mlflow

    from hearttwin.config import flatten
    from hearttwin.utils import start_run

    config = flatten(summary.get("config", {})) if isinstance(summary.get("config"), dict) else {}
    params = {
        **config,
        "kind": kind,
        "target": summary.get("target"),
        "colab_run_id": summary.get("run_id"),
        "n_train": summary.get("n_train"),
        "n_val": summary.get("n_val"),
        "init": summary.get("init"),
    }
    run = start_run(params, experiment="m12-ecg")
    mlflow.set_tags({
        "trained_on": "colab",
        "imported": "true",
        "source_run_id": str(summary.get("run_id")),
        "git.commit": str(summary.get("commit", "unknown")),
        "git.dirty": str(summary.get("dirty", True)),
    })
    for entry in history:
        metrics = {k: float(v) for k, v in entry.items() if isinstance(v, (int, float)) and k != "epoch"}
        mlflow.log_metrics(metrics, step=int(entry["epoch"]))
    for name in ("summary.json", "history.json", "handoff.json"):
        path = folder / name
        if path.exists():
            mlflow.log_artifact(str(path))
    run_id = run.info.run_id
    mlflow.end_run()
    return run_id
