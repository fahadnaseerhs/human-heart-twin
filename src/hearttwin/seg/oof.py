"""Out-of-fold prediction for the 100 training patients (M2-T3, S2-18 and S2-19).

Every training patient is segmented by the one fold model that never saw it. The
patient-overlap check is an assertion, not a comment: if a patient were ever
segmented by a model that trained on it, every Dice downstream -- and every
regional feature M5 derives from these masks -- would be quietly optimistic, and
nothing else in the pipeline would notice. ``assert_heldout`` raises instead.

Masks are written as NIfTI on the scanner's own grid, named exactly like
``hearttwin seg infer`` writes them, so M5 (`hearttwin.regional.sources`) reads
either source the same way.
"""

from __future__ import annotations

import json
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from hearttwin.io.cache import CACHE_DIR, cache_path, load_cached_or_fresh, read_cache
from hearttwin.io.nifti import write_volume
from hearttwin.seg.dataset import fold_pids, load_splits
from hearttwin.seg.infer import load_checkpoint, predict_patient
from hearttwin.seg.metrics import patient_dice
from hearttwin.seg.model import resolve_device
from hearttwin.seg.preprocess import prepare_patient

DEFAULT_PRED_ROOT = Path(__file__).resolve().parents[3] / "outputs" / "pred"
CHECKPOINT_PATTERN = "fold{fold}/last.pt"


class FoldAssignmentError(ValueError):
    """Raised when a patient is not held out by exactly one fold."""


@dataclass(frozen=True)
class OOFPatient:
    """One patient's out-of-fold prediction and its agreement with the expert mask."""

    pid: str
    group: str | None
    fold: int
    checkpoint: str
    paths: tuple[str, ...]
    dice: dict[str, float]


@dataclass(frozen=True)
class OOFRun:
    """Everything one `hearttwin seg oof` run produced."""

    run_group: str
    out_dir: Path
    patients: list[OOFPatient]
    manifest_path: Path
    table_path: Path | None


def holdout_fold(pid: str, spec: Mapping | None = None) -> int:
    """The fold whose validation side holds ``pid`` -- the only model allowed to segment it."""
    spec = spec or load_splits()
    holders = [f for f in range(len(spec["folds"])) if pid in spec["folds"][f]["val"]]
    if len(holders) != 1:
        raise FoldAssignmentError(
            f"{pid} is held out by {len(holders)} folds ({holders}); expected exactly 1. "
            "The splits file is not a partition by patient."
        )
    return holders[0]


def assert_heldout(pid: str, fold: int, spec: Mapping | None = None) -> None:
    """Raise unless ``fold`` trained without ``pid`` (M2-T3 AC-2)."""
    spec = spec or load_splits()
    if pid in fold_pids(fold, "train", spec):
        raise FoldAssignmentError(
            f"fold {fold} trained on {pid}: its prediction would not be out-of-fold"
        )
    if pid not in fold_pids(fold, "val", spec):
        raise FoldAssignmentError(f"fold {fold} does not hold {pid} out; refusing to predict it")


def resolve_fold_checkpoints(
    checkpoint_root: str | Path,
    *,
    pattern: str = CHECKPOINT_PATTERN,
    folds: Sequence[int] | None = None,
    spec: Mapping | None = None,
) -> dict[int, Path]:
    """Find one checkpoint per fold under ``checkpoint_root``.

    ``last.pt`` is the model: selecting ``best.pt`` on a validation score is how
    honest out-of-fold numbers become dishonest ones (M2-Q02 Option A).
    """
    spec = spec or load_splits()
    wanted = list(folds) if folds is not None else list(range(len(spec["folds"])))
    root = Path(checkpoint_root)
    found: dict[int, Path] = {}
    missing: list[str] = []
    for fold in wanted:
        path = root / pattern.format(fold=fold)
        if path.is_file():
            found[fold] = path
        else:
            missing.append(str(path))
    if missing:
        raise FileNotFoundError(
            "No checkpoint for " + ", ".join(missing) + ". Train the missing folds first: "
            "hearttwin seg train --config configs/seg/unet_r34_dicece.yaml --fold <K>"
        )
    return found


def predict_oof(
    checkpoints: Mapping[int, str | Path],
    *,
    run_group: str,
    out_root: str | Path | None = None,
    cache_dir: str | Path = CACHE_DIR,
    data_root: str | Path | None = None,
    device: str | None = None,
    pids: Sequence[str] | None = None,
    target_spacing: float | None = None,
    score: bool = True,
    table_path: str | Path | None = None,
) -> OOFRun:
    """Segment every training patient with the fold model that held it out.

    One checkpoint is loaded at a time (each is ~290 MB) and all of its held-out
    patients are predicted before the next is loaded.
    """
    spec = load_splits()
    dev = resolve_device(device)
    out_dir = Path(out_root or DEFAULT_PRED_ROOT) / run_group
    out_dir.mkdir(parents=True, exist_ok=True)

    requested = set(pids) if pids is not None else None
    results: list[OOFPatient] = []

    for fold in sorted(checkpoints):
        held_out = [p for p in fold_pids(fold, "val", spec) if requested is None or p in requested]
        if not held_out:
            continue
        ckpt = Path(checkpoints[fold])
        model, state = load_checkpoint(ckpt, dev)
        spacing_used = float(target_spacing or state.get("target_spacing", 1.5))

        for pid in held_out:
            assert_heldout(pid, fold, spec)
            if Path(cache_path(pid, Path(cache_dir))).exists():
                patient = read_cache(pid, Path(cache_dir))
            elif data_root is not None:
                patient = load_cached_or_fresh(pid, Path(data_root), cache_dir=Path(cache_dir))
            else:
                raise FileNotFoundError(
                    f"{pid} is not in the cache at {cache_dir} and no --data-root was given"
                )

            prepared = prepare_patient(patient, spacing_used)
            predicted = predict_patient(model, prepared, dev, native=True)

            written: list[str] = []
            for phase, frame in (("ED", patient.ed + 1), ("ES", patient.es + 1)):
                mask = predicted[f"mask_{phase}"]
                path = out_dir / f"{pid}_frame{frame:02d}_pred.nii.gz"
                # spacing is passed explicitly: ACDC's affine carries no voxel size.
                write_volume(path, mask, patient.affine, dtype=np.uint8, spacing=patient.spacing)
                written.append(path.name)

            dice: dict[str, float] = {}
            if score and patient.mask_ed is not None and patient.mask_es is not None:
                dice = patient_dice(
                    predicted["mask_ED"], patient.mask_ed, predicted["mask_ES"], patient.mask_es
                )

            results.append(
                OOFPatient(
                    pid=pid,
                    group=patient.group,
                    fold=fold,
                    checkpoint=str(ckpt),
                    paths=tuple(written),
                    dice=dice,
                )
            )

    results.sort(key=lambda r: r.pid)
    manifest_path = out_dir / "manifest.json"
    manifest_path.write_text(
        json.dumps(
            {
                "run_group": run_group,
                "source": f"oof:{run_group}",
                "n_patients": len(results),
                "splits_version": spec.get("version"),
                "checkpoints": {str(f): str(p) for f, p in sorted(checkpoints.items())},
                "patients": [
                    {
                        "pid": r.pid,
                        "group": r.group,
                        "fold": r.fold,
                        "checkpoint": r.checkpoint,
                        "files": list(r.paths),
                        "dice": {k: round(v, 4) for k, v in r.dice.items() if np.isfinite(v)},
                    }
                    for r in results
                ],
            },
            indent=2,
        ),
        encoding="utf-8",
    )

    written_table: Path | None = None
    if score and any(r.dice for r in results):
        import csv

        written_table = Path(table_path) if table_path else (
            Path(__file__).resolve().parents[3] / "reports" / "tables" / "m2_oof_seg.csv"
        )
        written_table.parent.mkdir(parents=True, exist_ok=True)
        keys = sorted({k for r in results for k in r.dice})
        with written_table.open("w", encoding="utf-8", newline="") as fh:
            writer = csv.writer(fh)
            writer.writerow(["pid", "group", "fold", *keys])
            for r in results:
                writer.writerow([r.pid, r.group or "", r.fold, *[r.dice.get(k, "") for k in keys]])

    return OOFRun(
        run_group=run_group,
        out_dir=out_dir,
        patients=results,
        manifest_path=manifest_path,
        table_path=written_table,
    )


def summarise_oof(run: OOFRun) -> dict[str, float]:
    """Mean Dice per key across patients, ignoring NaNs (absent structures)."""
    keys = sorted({k for r in run.patients for k in r.dice})
    out: dict[str, float] = {}
    for key in keys:
        vals = np.asarray(
            [r.dice[key] for r in run.patients if key in r.dice and np.isfinite(r.dice[key])],
            dtype=np.float64,
        )
        out[key] = float(vals.mean()) if vals.size else float("nan")
    return out
