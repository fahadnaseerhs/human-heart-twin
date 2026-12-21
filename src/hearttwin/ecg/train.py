"""Training the ECG network: pretrain, control, fine-tune (S12-08 to S12-12).

Three runs come out of this one file, and the file is the reason the comparison
is fair: the **recipe is shared** and only the ``init`` block differs.

| run | shards | target | init |
|---|---|---|---|
| pretrain | CODE-15% | code6 | scratch |
| control | PTB-XL | ptbxl5 | scratch |
| finetune | PTB-XL | ptbxl5 | the pretrain checkpoint's encoder |

Two rules carry over from the MRI arm:

1. **Fixed epochs, last checkpoint** (M2-Q02). Validation macro AUC is logged
   every epoch and never selects. ``best.pt`` is written for diagnostics only.
2. **Every run is reconstructable**: resolved config, seed, commit, dirty flag
   and — for the fine-tune — the pretraining run id, all recorded before the
   first batch.

And one rule that is new, because this arm runs on a Colab runtime with a
twelve-hour ceiling and a disconnect habit: **every epoch writes a resumable
checkpoint**, and ``--resume auto`` picks it up. A 46 GB pretraining run that
cannot survive a dropped session is not a plan.
"""

from __future__ import annotations

import json
import os
import time
from pathlib import Path
from typing import Any

import numpy as np
import torch
from torch.utils.data import DataLoader

from hearttwin.config import apply_overrides, flatten, load_config, lr_at
from hearttwin.ecg.dataset import EcgShardDataset, pos_weight, positions_for_role
from hearttwin.ecg.model import build_loss, build_model, count_parameters, load_encoder, resolve_device, swap_head
from hearttwin.ecg.shards import ShardReader
from hearttwin.ecg.spec import n_labels
from hearttwin.utils import git_state, seed_everything

REPO = Path(__file__).resolve().parents[3]
DEFAULT_CHECKPOINT_DIR = REPO / "outputs" / "ecg"


# ------------------------------------------------------------- validation --


@torch.no_grad()
def predict(
    model: torch.nn.Module,
    loader: DataLoader,
    device: torch.device,
    amp: bool = False,
) -> tuple[np.ndarray, np.ndarray]:
    """Sigmoid probabilities and labels over a loader. ``(n, n_labels)`` each."""
    model.eval()
    probabilities: list[np.ndarray] = []
    targets: list[np.ndarray] = []
    for batch in loader:
        signal = batch["signal"].to(device, non_blocking=True)
        with torch.amp.autocast("cuda", enabled=amp and device.type == "cuda"):
            logits = model(signal)
        probabilities.append(torch.sigmoid(logits.float()).cpu().numpy())
        targets.append(batch["label"].numpy())
    if not probabilities:
        empty = np.zeros((0, 0), dtype=np.float32)
        return empty, empty
    return np.concatenate(probabilities), np.concatenate(targets)


def macro_auc(probabilities: np.ndarray, targets: np.ndarray, labels: list[str]) -> dict[str, float]:
    """Per-label and macro AUC. A label with one class present scores NaN, not 0.5."""
    from sklearn.metrics import roc_auc_score

    out: dict[str, float] = {}
    scores: list[float] = []
    for index, name in enumerate(labels):
        column = targets[:, index]
        if column.min() == column.max():
            out[f"auc_{name}"] = float("nan")
            continue
        value = float(roc_auc_score(column, probabilities[:, index]))
        out[f"auc_{name}"] = value
        scores.append(value)
    out["auc_macro"] = float(np.mean(scores)) if scores else float("nan")
    return out


def early_stop_point(
    values: list[float],
    patience: int,
    min_delta: float = 5e-4,
) -> tuple[int, int | None]:
    """Where early stopping would select and where it would stop. Indices are 0-based epochs.

    Returns ``(selected, stopped)``: the epoch whose checkpoint is the model (the argmax of the
    monitored metric), and the epoch after which training would have halted, or ``None`` if the
    run ended before patience ran out.

    `min_delta` guards the patience counter only — an improvement smaller than it does not reset
    the clock — while the selected epoch is always the plain argmax, which is what `best.pt`
    holds. Keeping those two definitions apart is what lets a finished fixed-length run be
    reinterpreted under this rule without retraining (C10, 2026-12-11).
    """
    if not values:
        raise ValueError("no values to select from")
    best_value, waited = values[0], 0
    for index in range(1, len(values)):
        if values[index] > best_value + min_delta:
            best_value, waited = values[index], 0
        else:
            waited += 1
            if waited >= patience:
                selected = max(range(index + 1), key=lambda i: values[i])
                return selected, index
    return max(range(len(values)), key=lambda i: values[i]), None


# ---------------------------------------------------------------- training --


def _loader(dataset: EcgShardDataset, batch_size: int, shuffle: bool, workers: int, pin: bool) -> DataLoader:
    return DataLoader(
        dataset,
        batch_size=min(batch_size, max(1, len(dataset))),
        shuffle=shuffle,
        num_workers=workers,
        drop_last=shuffle and len(dataset) > batch_size,
        pin_memory=pin,
        persistent_workers=workers > 0,
    )


def train_from_config(
    config_path: str | Path,
    shards: str | Path,
    val_shards: str | Path | None = None,
    resume: str | None = None,
    device: str | None = None,
    overrides: dict[str, str] | None = None,
    checkpoint_dir: str | Path | None = None,
    log_mlflow: bool = True,
    split_path: str | Path | None = None,
    smoke: int = 0,
) -> dict[str, Any]:
    """Run one of the three runs. Which one is decided by the config's ``run`` block.

    `smoke` caps both splits at that many records and the run at two epochs —
    the equivalent of M2's S2-15 gate, and the thing to run on the laptop's CPU
    before a single minute of Colab time is spent.
    """
    cfg = apply_overrides(load_config(config_path), overrides or {})
    dev = resolve_device(device)
    seed = int(cfg.get("seed", 0))
    seed_everything(seed)

    run_cfg = cfg.get("run", {})
    train_cfg = cfg.get("train", {})
    optim_cfg = cfg.get("optim", {})
    sched_cfg = cfg.get("schedule", {})
    init_cfg = cfg.get("init", {})
    data_cfg = cfg.get("data", {})
    stop_cfg = cfg.get("early_stopping", {})

    kind = str(run_cfg.get("kind", "control"))
    target = str(run_cfg.get("target", "ptbxl5"))
    if kind not in {"pretrain", "control", "finetune"}:
        raise SystemExit(f"run.kind {kind!r} is not one of pretrain, control, finetune")

    epochs = 2 if smoke else int(train_cfg.get("epochs", 30))
    batch_size = int(train_cfg.get("batch_size", 128))
    # Dataloading is the bottleneck, not the GPU: a sample costs ~400 us of CPU (crop, augment,
    # transpose) against a few ms of GPU for a batch of 128. Measured 2026-12-10. So use the cores
    # that are there -- but never more than the machine has, or the workers fight each other.
    workers = int(train_cfg.get("num_workers", 2))
    available = os.cpu_count() or 1
    if workers > available:
        print(f"note: num_workers {workers} > {available} cpu(s); using {available}")
        workers = available
    grad_clip = float(train_cfg.get("grad_clip", 5.0))
    use_amp = bool(train_cfg.get("amp", True)) and dev.type == "cuda"
    if dev.type == "cuda" and bool(train_cfg.get("cudnn_benchmark", True)):
        # Every batch has the same shape, so let cuDNN pick its fastest kernels once instead of
        # re-deciding each call. It can change the floating-point order slightly, which is why it
        # is a config key: both arms of a comparison must have it set the same way.
        torch.backends.cudnn.benchmark = True
    window = int(data_cfg.get("window", 4096))

    # ---- data
    reader = ShardReader(shards)
    if reader.meta.target != target:
        raise SystemExit(
            f"{shards} holds {reader.meta.target} labels but the config asks for {target}. "
            "A head cannot be trained on columns that mean something else."
        )
    assignment = None
    if split_path is not None:
        from hearttwin.ecg.splits import read_split

        split = read_split(split_path)
        assignment = split["ptbxl" if reader.meta.source == "ptbxl" else "code15"]["roles"]

    train_positions = positions_for_role(reader, "train", assignment)
    val_reader = ShardReader(val_shards) if val_shards else reader
    val_positions = positions_for_role(val_reader, "val", assignment)
    if not train_positions:
        raise SystemExit("no training records after the split; check splits/ecg_v1.json against the shard index")
    if smoke:
        train_positions = train_positions[:smoke]
        val_positions = val_positions[: max(2, smoke // 4)]

    # ---- the leakage alarm, on the rows actually used (AC-3)
    from hearttwin.ecg.splits import assert_index_clean

    train_set_positions = set(train_positions)
    ordered = sorted(train_set_positions | set(val_positions))
    used = reader.index.iloc[ordered].copy()
    used["role"] = ["train" if p in train_set_positions else "val" for p in ordered]
    leakage = assert_index_clean(used)

    train_set = EcgShardDataset(
        reader=reader, positions=train_positions, window=window, train=True, seed=seed,
        scale_range=tuple(data_cfg.get("scale_range", (0.8, 1.25))),
        wander_mv=float(data_cfg.get("wander_mv", 0.1)),
        lead_dropout=float(data_cfg.get("lead_dropout", 0.1)),
    )
    val_set = EcgShardDataset(reader=val_reader, positions=val_positions, window=window, train=False, seed=seed)
    pin = dev.type == "cuda"
    train_loader = _loader(train_set, batch_size, True, workers, pin)
    val_loader = _loader(val_set, batch_size, False, workers, pin)

    # ---- model and the one difference between the runs
    model_cfg = dict(cfg.get("model", {}))
    model_cfg["target"] = target
    model = build_model(model_cfg)
    init_note: dict[str, Any] = {"init": "scratch"}
    if kind == "finetune":
        checkpoint = init_cfg.get("encoder_checkpoint")
        if not checkpoint:
            raise SystemExit("run.kind is finetune but init.encoder_checkpoint is empty")
        pretrain_model_cfg = dict(model_cfg)
        pretrain_model_cfg["target"] = str(init_cfg.get("pretrained_target", "code6"))
        donor = build_model(pretrain_model_cfg)
        meta = load_encoder(donor, checkpoint, map_location="cpu")
        model.load_state_dict(donor.encoder_state(), strict=False)
        model = swap_head(model, n_labels(target))
        init_note = {"init": "pretrained", "encoder_checkpoint": str(checkpoint), **meta}
    model = model.to(dev)

    weights = pos_weight(reader, train_positions) if bool(train_cfg.get("pos_weight", True)) else None
    loss_fn = build_loss(cfg.get("loss", {}), weights)
    if weights is not None:
        loss_fn = loss_fn.to(dev)

    optimiser = torch.optim.AdamW(
        model.parameters(),
        lr=float(optim_cfg.get("lr", 1e-3)),
        weight_decay=float(optim_cfg.get("weight_decay", 1e-2)),
    )
    scaler = torch.amp.GradScaler("cuda", enabled=use_amp)

    commit, dirty = git_state()
    run_id = "local"
    mlflow_run = None
    if log_mlflow:
        try:
            from hearttwin.utils import start_run

            flat = flatten(cfg)
            flat.update({
                "device": str(dev), "seed": seed, "kind": kind, "target": target,
                "shards": str(shards), "n_train": len(train_positions), "n_val": len(val_positions),
                **init_note,
            })
            mlflow_run = start_run(flat, experiment="m12-ecg")
            run_id = mlflow_run.info.run_id
        except Exception as exc:
            print(f"warning: MLflow logging is off ({type(exc).__name__}: {exc})")

    checkpoints = Path(checkpoint_dir or DEFAULT_CHECKPOINT_DIR) / kind
    checkpoints.mkdir(parents=True, exist_ok=True)

    # ---- resume: the Colab survival rule
    start_epoch = 0
    history: list[dict[str, Any]] = []
    resume_path: Path | None = None
    if resume == "auto":
        candidate = checkpoints / "last.pt"
        resume_path = candidate if candidate.exists() else None
        if resume_path is None:
            print(f"--resume auto: no {candidate}, starting from epoch 0")
    elif resume:
        resume_path = Path(resume)
    if resume_path is not None:
        state = torch.load(resume_path, map_location=dev, weights_only=False)
        model.load_state_dict(state["model_state"])
        optimiser.load_state_dict(state["optimiser_state"])
        if state.get("scaler_state") and use_amp:
            scaler.load_state_dict(state["scaler_state"])
        start_epoch = int(state.get("epoch", -1)) + 1
        history = list(state.get("history", []))
        run_id = state.get("run_id", run_id) if mlflow_run is None else run_id
        print(f"resumed {resume_path} at epoch {start_epoch}/{epochs}")

    labels = list(reader.meta.labels)
    print(f"run {run_id} | {kind} | commit {commit}{' (dirty)' if dirty else ''} | device {dev}")
    print(f"{count_parameters(model):,} parameters | {len(train_positions):,} train / {len(val_positions):,} val "
          f"records | {leakage['n_patients']:,} patients | leakage: {leakage['leakage']}")
    print(f"init: {init_note['init']}" + (f" from {init_note.get('pretrained_run_id')}" if kind == "finetune" else ""))
    if start_epoch >= epochs:
        print(f"nothing to do: the checkpoint is already at epoch {start_epoch} of {epochs}")

    def log_metrics(metrics: dict[str, float], step: int) -> None:
        if mlflow_run is None:
            return
        import mlflow

        mlflow.log_metrics({k: float(v) for k, v in metrics.items() if np.isfinite(v)}, step=step)

    def save(name: str, epoch: int) -> Path:
        path = checkpoints / name
        temporary = path.with_suffix(".pt.tmp")
        torch.save(
            {
                "model_state": model.state_dict(),
                "optimiser_state": optimiser.state_dict(),
                "scaler_state": scaler.state_dict() if use_amp else None,
                "epoch": epoch,
                "epochs": epochs,
                "history": history,
                "config": cfg,
                "model_cfg": model_cfg,
                "kind": kind,
                "target": target,
                "labels": labels,
                "seed": seed,
                "run_id": run_id,
                "commit": commit,
                "dirty": dirty,
                **init_note,
            },
            temporary,
        )
        temporary.replace(path)  # atomic: a disconnect mid-save never corrupts last.pt
        return path

    # Early stopping (C10, decided 2026-12-11). The LR schedule still spans `train.epochs`, so
    # the trajectory is unchanged and a run is simply halted and rolled back to its best epoch.
    # That is what makes an already-finished fixed-length run reinterpretable under this rule.
    stop_enabled = bool(stop_cfg.get("enabled", False))
    patience = int(stop_cfg.get("patience", 8))
    min_delta = float(stop_cfg.get("min_delta", 5e-4))
    restore_best = bool(stop_cfg.get("restore_best", True))
    best_epoch = -1
    waited = 0

    lr = float(optim_cfg.get("lr", 1e-3))
    min_lr = float(sched_cfg.get("min_lr", 1e-6))
    warmup = int(sched_cfg.get("warmup_epochs", 1))
    steps_per_epoch = max(1, len(train_loader))
    global_step = start_epoch * steps_per_epoch
    best_macro = -1.0
    started = time.time()

    try:
        for epoch in range(start_epoch, epochs):
            model.train()
            epoch_loss = 0.0
            epoch_started = time.time()
            for batch in train_loader:
                for group in optimiser.param_groups:
                    group["lr"] = lr_at(global_step, steps_per_epoch, warmup, epochs, lr, min_lr)
                signal = batch["signal"].to(dev, non_blocking=True)
                labels_tensor = batch["label"].to(dev, non_blocking=True)

                optimiser.zero_grad(set_to_none=True)
                with torch.amp.autocast("cuda", enabled=use_amp):
                    logits = model(signal)
                    loss = loss_fn(logits, labels_tensor)
                scaler.scale(loss).backward()
                scaler.unscale_(optimiser)
                torch.nn.utils.clip_grad_norm_(model.parameters(), grad_clip)
                scaler.step(optimiser)
                scaler.update()

                epoch_loss += float(loss.detach())
                global_step += 1

            mean_loss = epoch_loss / steps_per_epoch
            probabilities, targets = predict(model, val_loader, dev, use_amp)
            scores = macro_auc(probabilities, targets, labels) if len(probabilities) else {"auc_macro": float("nan")}
            entry = {
                "epoch": epoch,
                "loss": mean_loss,
                "lr": optimiser.param_groups[0]["lr"],
                "seconds": round(time.time() - epoch_started, 1),
                **scores,
            }
            history.append(entry)
            log_metrics({"loss": mean_loss, "lr": entry["lr"], **scores}, epoch)
            print(
                f"epoch {epoch + 1}/{epochs} loss {mean_loss:.4f} | val macro AUC "
                f"{scores.get('auc_macro', float('nan')):.4f} | {entry['seconds']:.0f}s",
                flush=True,
            )

            score = scores.get("auc_macro", float("nan"))
            if np.isfinite(score) and score > best_macro:
                if score > best_macro + min_delta:
                    waited = 0          # a real improvement resets the clock
                else:
                    waited += 1         # a tiny one is progress, but not enough to wait longer for
                best_macro, best_epoch = score, epoch
                save("best.pt", epoch)
            else:
                waited += 1
            save("last.pt", epoch)      # every epoch: a disconnect costs one epoch
            (checkpoints / "history.json").write_text(json.dumps(history, indent=2), encoding="utf-8")

            if stop_enabled and waited >= patience:
                print(f"early stopping: no improvement above {min_delta} for {waited} epochs; "
                      f"best was epoch {best_epoch + 1} at {best_macro:.4f}", flush=True)
                break
    finally:
        if mlflow_run is not None:
            import mlflow

            mlflow.end_run()

    # The model is the selected checkpoint, whichever rule chose it, and it is always `last.pt`
    # so that nothing downstream has to know which rule was in force.
    selection = "last epoch (fixed budget)"
    if stop_enabled and restore_best and best_epoch >= 0:
        state = torch.load(checkpoints / "best.pt", map_location=dev, weights_only=False)
        model.load_state_dict(state["model_state"])
        save("last.pt", best_epoch)
        selection = f"early stopping, best epoch {best_epoch + 1} (patience {patience})"
        print(f"restored epoch {best_epoch + 1} ({best_macro:.4f}) and wrote it as last.pt")

    final = history[-1] if history else {}
    summary = {
        "run_id": run_id,
        "kind": kind,
        "target": target,
        "commit": commit,
        "dirty": dirty,
        "epochs": epochs,
        "epochs_done": (history[-1]["epoch"] + 1) if history else start_epoch,
        "n_train": len(train_positions),
        "n_val": len(val_positions),
        "final_val_auc_macro": final.get("auc_macro"),
        "selection": selection,
        "model_file": "last.pt",   # the trainer always writes the selected epoch there
        "selected_epoch": (best_epoch + 1) if (stop_enabled and best_epoch >= 0) else
                          ((history[-1]["epoch"] + 1) if history else None),
        "early_stopped": bool(stop_enabled and history and len(history) < epochs),
        "val_auc_macro_selected": best_macro if (stop_enabled and best_epoch >= 0) else final.get("auc_macro"),
        "best_val_auc_macro": best_macro if best_macro >= 0 else None,
        "leakage": leakage,
        "labels": labels,
        "wall_clock_s": round(time.time() - started, 1),
        "checkpoints": str(checkpoints),
        "device": str(dev),
        "shards": str(shards),
        **init_note,
    }
    (checkpoints / "summary.json").write_text(json.dumps(summary, indent=2, default=str), encoding="utf-8")
    return summary
