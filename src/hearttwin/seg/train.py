"""Training the baseline 2D U-Net (M2-T2, S2-11 to S2-15).

Two rules shape this file:

1. **Fixed epochs, last checkpoint.** Validation is logged every 5 epochs and
   is never used to stop or to select (M2-Q02, Option A). `best.pt` is written
   for diagnostics only; `last.pt` is the model. Selecting on validation would
   turn the validation fold into a second training signal and the out-of-fold
   masks M6 depends on would no longer be honest.
2. **Every run is reconstructable.** The resolved config, the seed, the commit
   and whether the tree was dirty all go to MLflow before the first batch.
"""

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any

import numpy as np
import torch
from torch.utils.data import DataLoader

from hearttwin.config import apply_overrides, flatten, load_config, lr_at  # noqa: F401  (re-exported)
from hearttwin.seg.dataset import SliceDataset, fold_pids
from hearttwin.seg.metrics import patient_dice, soft_dice_from_logits, summarise_dice
from hearttwin.seg.model import build_loss, build_model, count_parameters, resolve_device
from hearttwin.seg.preprocess import DEFAULT_TARGET_SPACING, load_prepared
from hearttwin.seg.transforms import train_transforms
from hearttwin.utils import git_state, seed_everything

REPO = Path(__file__).resolve().parents[3]
DEFAULT_CHECKPOINT_DIR = REPO / "outputs" / "checkpoints"
DEFAULT_FIGURE_DIR = REPO / "reports" / "figures"

#: The overfit check uses one patient per pathology so it cannot pass by
#: learning a single heart shape.
OVERFIT_GROUPS = ("NOR", "DCM", "HCM", "RV")


# ------------------------------------------------------------- validation --


@torch.no_grad()
def validate_fold(
    model: torch.nn.Module,
    fold: int,
    root: Path,
    device: torch.device,
    target_spacing: float = DEFAULT_TARGET_SPACING,
    pids: list[str] | None = None,
    cache_root: Path | None = None,
) -> tuple[dict[str, float], list[dict[str, Any]]]:
    """3D per-patient Dice at ED and ES over the fold's validation patients (S2-12).

    Slices are reassembled into a volume before scoring, and the comparison
    happens at the **prepared** spacing against the resampled ground truth, so
    no interpolation of the reference mask enters the number.
    """
    from hearttwin.seg.infer import predict_probabilities

    model.eval()
    val_pids = pids if pids is not None else fold_pids(fold, "val")
    rows: list[dict[str, Any]] = []
    for pid in val_pids:
        prepared = load_prepared(pid, root, target_spacing, cache_root)
        if prepared.mask_ed is None or prepared.mask_es is None:
            continue
        pred_ed = np.argmax(predict_probabilities(model, prepared.image_ed, device), axis=1).astype(np.uint8)
        pred_es = np.argmax(predict_probabilities(model, prepared.image_es, device), axis=1).astype(np.uint8)
        row = {"pid": pid, **patient_dice(pred_ed, prepared.mask_ed, pred_es, prepared.mask_es)}
        rows.append(row)
    return summarise_dice(rows), rows


# ---------------------------------------------------------------- training --


def pick_overfit_pids(fold: int, n: int, root: Path, target_spacing: float, cache_root: Path | None = None):
    """One training patient per pathology, up to `n` (S2-15)."""
    candidates = fold_pids(fold, "train")
    by_group: dict[str, str] = {}
    for pid in candidates:
        group = load_prepared(pid, root, target_spacing, cache_root).group
        if group and group not in by_group:
            by_group[group] = pid
        if len(by_group) >= len(OVERFIT_GROUPS):
            break
    chosen = [by_group[g] for g in OVERFIT_GROUPS if g in by_group]
    chosen += [pid for pid in candidates if pid not in chosen]
    return chosen[:n]


@torch.no_grad()
def evaluate_overfit(
    model: torch.nn.Module,
    pids: list[str],
    root: Path,
    device: torch.device,
    target_spacing: float = DEFAULT_TARGET_SPACING,
    cache_root: Path | None = None,
) -> tuple[dict[str, float], list[dict[str, Any]]]:
    """3D per-patient Dice over the overfit patients themselves (S2-15, final measure).

    The per-batch Dice printed during the loop is noisy: a batch of 16 slices
    drawn from ~78 may be mostly apical slices where the RV is a dozen pixels,
    and the batch mean swings by several points from step to step. The question
    S2-15 actually asks — "has the pipeline memorised these four patients?" —
    is answered over **all** their slices at once, which is what this does.
    """
    from hearttwin.seg.infer import predict_probabilities

    model.eval()
    rows: list[dict[str, Any]] = []
    for pid in pids:
        prepared = load_prepared(pid, root, target_spacing, cache_root)
        if prepared.mask_ed is None or prepared.mask_es is None:
            continue
        pred_ed = np.argmax(predict_probabilities(model, prepared.image_ed, device), axis=1).astype(np.uint8)
        pred_es = np.argmax(predict_probabilities(model, prepared.image_es, device), axis=1).astype(np.uint8)
        rows.append(
            {"pid": pid, "group": prepared.group, **patient_dice(pred_ed, prepared.mask_ed, pred_es, prepared.mask_es)}
        )
    return summarise_dice([{k: v for k, v in r.items() if k != "group"} for r in rows]), rows


def train_from_config(
    config_path: str | Path,
    fold: int = 0,
    data_root: str | Path = ".",
    overfit: int = 0,
    resume: str | None = None,
    device: str | None = None,
    overrides: dict[str, str] | None = None,
    checkpoint_dir: str | Path | None = None,
    log_mlflow: bool = True,
    cache_root: str | Path | None = None,
) -> dict[str, Any]:
    """Train one fold, or run the S2-15 overfit check when `overfit` is set."""
    cfg = apply_overrides(load_config(config_path), overrides or {})
    root = Path(data_root)
    dev = resolve_device(device)

    seed = int(cfg.get("seed", 0))
    seed_everything(seed)

    train_cfg = cfg.get("train", {})
    data_cfg = cfg.get("data", {})
    optim_cfg = cfg.get("optim", {})
    sched_cfg = cfg.get("schedule", {})

    target_spacing = float(data_cfg.get("target_spacing", DEFAULT_TARGET_SPACING))
    patch = int(data_cfg.get("patch", 224))
    jitter = int(data_cfg.get("jitter", 16))
    batch_size = int(train_cfg.get("batch_size", 16))
    epochs = int(train_cfg.get("epochs", 150))
    grad_clip = float(train_cfg.get("grad_clip", 12.0))
    num_workers = int(train_cfg.get("num_workers", 0))
    use_amp = bool(train_cfg.get("amp", True)) and dev.type == "cuda"
    validate_every = int(cfg.get("validate_every", 5))

    # ---- the overfit check changes the task, so it says so loudly
    is_overfit = overfit > 0
    cache_root = None if cache_root is None else Path(cache_root)
    if is_overfit:
        pids = pick_overfit_pids(fold, overfit, root, target_spacing, cache_root)
        iterations = int(cfg.get("overfit_iterations", 200))
        transforms = None  # S2-15: no augmentation; the point is to memorise
        print(f"OVERFIT CHECK (S2-15): {len(pids)} patients {pids}, {iterations} iterations, no augmentation")
    else:
        pids = None
        iterations = 0
        transforms = train_transforms(patch=patch, seed=seed)

    dataset = SliceDataset(
        fold=fold,
        part="train",
        root=root,
        transforms=transforms,
        patch=patch,
        jitter=0 if is_overfit else jitter,
        target_spacing=target_spacing,
        cache_root=cache_root,
        pids=pids,
        full_slice=False,
    )
    if dataset.oversized:
        print(f"note: {len(dataset.oversized)} volume(s) have foreground wider than {patch} px: "
              f"{dataset.oversized[:5]}")

    loader = DataLoader(
        dataset,
        batch_size=min(batch_size, len(dataset)),
        shuffle=True,
        num_workers=num_workers,
        drop_last=len(dataset) > batch_size,
        pin_memory=dev.type == "cuda",
    )

    model = build_model(cfg.get("model", {})).to(dev)
    loss_fn = build_loss(cfg.get("loss", {}))
    optimiser = torch.optim.AdamW(
        model.parameters(),
        lr=float(optim_cfg.get("lr", 3e-4)),
        weight_decay=float(optim_cfg.get("weight_decay", 1e-4)),
    )
    scaler = torch.amp.GradScaler("cuda", enabled=use_amp)

    start_epoch = 0
    if resume:
        state = torch.load(resume, map_location=dev, weights_only=False)
        model.load_state_dict(state["model_state"])
        optimiser.load_state_dict(state["optimiser_state"])
        start_epoch = int(state.get("epoch", 0)) + 1
        print(f"resumed from {resume} at epoch {start_epoch}")

    commit, dirty = git_state()
    run_id = "local"
    mlflow_run = None
    if log_mlflow:
        try:
            from hearttwin.utils import start_run

            flat = flatten(cfg)
            flat.update({"fold": fold, "overfit": overfit, "device": str(dev), "seed": seed})
            mlflow_run = start_run(flat, experiment="m2-segmentation")
            run_id = mlflow_run.info.run_id
        except Exception as exc:
            print(f"warning: MLflow logging is off ({type(exc).__name__}: {exc})")

    checkpoints = Path(checkpoint_dir or DEFAULT_CHECKPOINT_DIR) / run_id
    checkpoints.mkdir(parents=True, exist_ok=True)

    print(f"run {run_id} | commit {commit}{' (dirty)' if dirty else ''} | device {dev} | "
          f"{count_parameters(model):,} parameters")
    print(f"fold {fold}: {len(dataset)} training slices from {len(dataset.pids)} patients")

    history: list[dict[str, Any]] = []
    best_mean = -1.0
    started = time.time()

    def log_metrics(metrics: dict[str, float], step: int) -> None:
        if mlflow_run is None:
            return
        import mlflow

        mlflow.log_metrics({k: float(v) for k, v in metrics.items() if np.isfinite(v)}, step=step)

    def save(name: str, epoch: int) -> Path:
        path = checkpoints / name
        torch.save(
            {
                "model_state": model.state_dict(),
                "optimiser_state": optimiser.state_dict(),
                "epoch": epoch,
                "config": cfg,
                "model_cfg": cfg.get("model", {}),
                "fold": fold,
                "seed": seed,
                "run_id": run_id,
                "commit": commit,
                "dirty": dirty,
                "target_spacing": target_spacing,
            },
            path,
        )
        return path

    try:
        if is_overfit:
            summary = _run_overfit(model, loader, loss_fn, optimiser, dev, iterations, log_metrics)
            save("overfit.pt", 0)

            # The verdict is taken over all of the patients' slices, not the last batch.
            final, rows = evaluate_overfit(model, list(pids or []), root, dev, target_spacing, cache_root)
            passed = bool(np.isfinite(final.get("mean", float("nan"))) and final["mean"] > 0.95)
            print()
            print("overfit check, 3D Dice over every slice of the 4 patients:")
            for row in rows:
                print(
                    f"  {row['pid']} ({row['group']}): LV {row['LV_ED']:.3f}/{row['LV_ES']:.3f}  "
                    f"MYO {row['MYO_ED']:.3f}/{row['MYO_ES']:.3f}  RV {row['RV_ED']:.3f}/{row['RV_ES']:.3f}  "
                    f"(ED/ES)"
                )
            print(
                f"  mean {final.get('mean', float('nan')):.4f} | LV {final.get('LV', float('nan')):.4f} "
                f"MYO {final.get('MYO', float('nan')):.4f} RV {final.get('RV', float('nan')):.4f}"
                f" -> {'PASS' if passed else 'FAIL'} (threshold 0.95)"
            )
            log_metrics({f"overfit_final_{k}": v for k, v in final.items()}, iterations)
            summary.update(
                {
                    "run_id": run_id,
                    "commit": commit,
                    "dirty": dirty,
                    "patients": ",".join(pids or []),
                    "overfit_3d_mean": final.get("mean"),
                    "overfit_3d_LV": final.get("LV"),
                    "overfit_3d_MYO": final.get("MYO"),
                    "overfit_3d_RV": final.get("RV"),
                    "overfit_passed": passed,
                }
            )
            (checkpoints / "overfit_per_patient.json").write_text(json.dumps(rows, indent=2), encoding="utf-8")
        else:
            steps_per_epoch = max(1, len(loader))
            global_step = start_epoch * steps_per_epoch
            lr = float(optim_cfg.get("lr", 3e-4))
            min_lr = float(sched_cfg.get("min_lr", 1e-6))
            warmup = int(sched_cfg.get("warmup_epochs", 5))

            for epoch in range(start_epoch, epochs):
                model.train()
                epoch_loss = 0.0
                for batch in loader:
                    for group in optimiser.param_groups:
                        group["lr"] = lr_at(global_step, steps_per_epoch, warmup, epochs, lr, min_lr)
                    images = batch["image"].to(dev, non_blocking=True)
                    labels = batch["label"].to(dev, non_blocking=True)

                    optimiser.zero_grad(set_to_none=True)
                    with torch.amp.autocast("cuda", enabled=use_amp):
                        logits = model(images)
                        loss = loss_fn(logits, labels)
                    scaler.scale(loss).backward()
                    scaler.unscale_(optimiser)
                    torch.nn.utils.clip_grad_norm_(model.parameters(), grad_clip)
                    scaler.step(optimiser)
                    scaler.update()

                    epoch_loss += float(loss.detach())
                    global_step += 1

                mean_loss = epoch_loss / steps_per_epoch
                entry: dict[str, Any] = {"epoch": epoch, "loss": mean_loss, "lr": optimiser.param_groups[0]["lr"]}
                log_metrics({"loss": mean_loss, "lr": entry["lr"]}, epoch)

                if validate_every and ((epoch + 1) % validate_every == 0 or epoch == epochs - 1):
                    summary_dice, rows = validate_fold(model, fold, root, dev, target_spacing, cache_root=cache_root)
                    entry.update({f"val_{k}": v for k, v in summary_dice.items()})
                    log_metrics({f"val_{k}": v for k, v in summary_dice.items()}, epoch)
                    print(
                        f"epoch {epoch + 1}/{epochs} loss {mean_loss:.4f} | "
                        f"val LV {summary_dice.get('LV', float('nan')):.4f} "
                        f"MYO {summary_dice.get('MYO', float('nan')):.4f} "
                        f"RV {summary_dice.get('RV', float('nan')):.4f}"
                    )
                    if summary_dice.get("mean", -1) > best_mean:
                        best_mean = summary_dice["mean"]
                        save("best.pt", epoch)  # diagnostics only; never the shipped model
                    (checkpoints / "val_per_patient.json").write_text(json.dumps(rows, indent=2), encoding="utf-8")
                else:
                    print(f"epoch {epoch + 1}/{epochs} loss {mean_loss:.4f}")

                history.append(entry)
                save("last.pt", epoch)  # S2-13: every epoch, so a disconnect costs one epoch

            final_dice, rows = validate_fold(model, fold, root, dev, target_spacing, cache_root=cache_root)
            summary = {
                "run_id": run_id,
                "commit": commit,
                "dirty": dirty,
                "epochs": epochs,
                "final_val_LV": final_dice.get("LV"),
                "final_val_MYO": final_dice.get("MYO"),
                "final_val_RV": final_dice.get("RV"),
                "final_val_mean": final_dice.get("mean"),
            }
            (checkpoints / "history.json").write_text(json.dumps(history, indent=2), encoding="utf-8")
            (checkpoints / "val_per_patient.json").write_text(json.dumps(rows, indent=2), encoding="utf-8")
    finally:
        if mlflow_run is not None:
            import mlflow

            mlflow.end_run()

    summary["wall_clock_s"] = round(time.time() - started, 1)
    summary["checkpoints"] = str(checkpoints)
    summary["device"] = str(dev)
    (checkpoints / "summary.json").write_text(json.dumps(summary, indent=2, default=str), encoding="utf-8")
    return summary


def _run_overfit(model, loader, loss_fn, optimiser, device, iterations, log_metrics) -> dict[str, Any]:
    """S2-15: can the pipeline learn at all?

    A few patients, no augmentation, a few hundred steps. Training Dice must
    pass 0.95. If it does not, nothing downstream is worth running: the fault
    is in the data path (labels, spacing, orientation) or the loss, and the
    Debugger's checklist starts there.
    """
    model.train()
    step = 0
    last_dice = float("nan")
    best_dice = float("nan")
    iterator = iter(loader)
    while step < iterations:
        try:
            batch = next(iterator)
        except StopIteration:
            iterator = iter(loader)
            batch = next(iterator)

        images = batch["image"].to(device)
        labels = batch["label"].to(device)
        optimiser.zero_grad(set_to_none=True)
        logits = model(images)
        loss = loss_fn(logits, labels)
        loss.backward()
        optimiser.step()

        loss_value = float(loss.detach())
        last_dice = soft_dice_from_logits(logits, labels)
        if not np.isfinite(best_dice) or last_dice > best_dice:
            best_dice = last_dice
        if step % 10 == 0 or step == iterations - 1:
            print(f"  iter {step + 1:4d}/{iterations}  loss {loss_value:.4f}  train Dice {last_dice:.4f}", flush=True)
            log_metrics({"overfit_loss": loss_value, "overfit_dice": last_dice}, step)
        step += 1

    passed = bool(np.isfinite(last_dice) and last_dice > 0.95)
    verdict = "PASS" if passed else "FAIL"
    print()
    print(
        f"overfit check: final training Dice {last_dice:.4f} (best {best_dice:.4f}) "
        f"-> {verdict} (threshold 0.95)"
    )
    if not passed:
        print("  FAIL means the data path or the loss is wrong. Run the Debugger checklist before any full run:")
        print("  labels -> spacing/orientation -> leakage -> augmentation -> loss/metric -> optimisation")
    return {"overfit_final_dice": last_dice, "overfit_best_dice": best_dice, "overfit_passed": passed,
            "overfit_iterations": iterations}
