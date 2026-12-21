"""Out-of-fold prediction: fold assignment, the held-out guard, and the whole loop (M2-T3)."""

from __future__ import annotations

import json

import numpy as np
import pytest
import torch
from torch import nn

from hearttwin.io.acdc import Patient
from hearttwin.io.cache import write_cache
from hearttwin.seg.dataset import fold_pids, load_splits
from hearttwin.seg.oof import (
    FoldAssignmentError,
    assert_heldout,
    holdout_fold,
    predict_oof,
    resolve_fold_checkpoints,
    summarise_oof,
)

# One patient from each fold's validation side, read from the real splits file.
PIDS_BY_FOLD = {fold: fold_pids(fold, "val")[0] for fold in range(5)}


class RingModel(nn.Module):
    """A stand-in for a trained network: always predicts the same heart-shaped ring.

    Lets the whole out-of-fold path be exercised before a single GPU hour is spent.
    """

    def forward(self, x: torch.Tensor) -> torch.Tensor:  # noqa: D102
        b, _, h, w = x.shape
        yy, xx = torch.meshgrid(
            torch.arange(h, dtype=torch.float32), torch.arange(w, dtype=torch.float32), indexing="ij"
        )
        r = torch.hypot(yy - h / 2.0, xx - w / 2.0)
        label = torch.zeros((h, w), dtype=torch.long)
        label[(r > 10.0) & (r <= 16.0)] = 2  # myocardium
        label[r <= 10.0] = 3  # cavity
        label[(r > 16.0) & (r <= 22.0) & (xx < w / 2.0)] = 1  # right ventricle, septal side
        logits = nn.functional.one_hot(label, num_classes=4).permute(2, 0, 1).float() * 12.0
        return logits.unsqueeze(0).repeat(b, 1, 1, 1)


def _fake_patient(pid: str, group: str = "NOR", n_z: int = 4, size: int = 64) -> Patient:
    rng = np.random.default_rng(abs(hash(pid)) % (2**32))
    shape = (n_z, size, size)
    image = rng.normal(100.0, 10.0, size=shape).astype(np.float32)
    mask = np.zeros(shape, dtype=np.uint8)
    yy, xx = np.ogrid[:size, :size]
    r = np.hypot(yy - size / 2.0, xx - size / 2.0)
    mask[:, (r > 10) & (r <= 16)] = 2
    mask[:, r <= 10] = 3
    mask[:, (r > 16) & (r <= 22) & (xx < size / 2)] = 1
    return Patient(
        pid=pid,
        split="train",
        group=group,
        height_cm=170.0,
        weight_kg=70.0,
        ed=0,
        es=11,
        n_frames=30,
        cine=None,
        img_ed=image,
        img_es=image.copy(),
        mask_ed=mask,
        mask_es=mask.copy(),
        spacing=(10.0, 1.5, 1.5),
        affine=np.diag([-1.0, -1.0, 1.0, 1.0]),
    )


@pytest.fixture
def oof_cache(tmp_path):
    cache = tmp_path / "cache"
    for pid in PIDS_BY_FOLD.values():
        write_cache(_fake_patient(pid), cache)
    return cache


@pytest.fixture
def stub_checkpoints(monkeypatch, tmp_path):
    """Five 'checkpoints' that all load the same ring model."""
    import hearttwin.seg.oof as oof_mod

    paths = {}
    for fold in range(5):
        path = tmp_path / f"fold{fold}" / "last.pt"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"stub")
        paths[fold] = path

    def fake_load_checkpoint(checkpoint, device):
        return RingModel(), {"run_id": "stub", "target_spacing": 1.5}

    monkeypatch.setattr(oof_mod, "load_checkpoint", fake_load_checkpoint)
    return paths


def test_every_training_patient_is_held_out_by_exactly_one_fold():
    spec = load_splits()
    assignment = {f"patient{i:03d}": holdout_fold(f"patient{i:03d}", spec) for i in range(1, 101)}
    assert len(assignment) == 100
    counts = {fold: sum(1 for f in assignment.values() if f == fold) for fold in range(5)}
    assert counts == {0: 20, 1: 20, 2: 20, 3: 20, 4: 20}


def test_assert_heldout_refuses_a_patient_the_fold_trained_on():
    """The check that keeps out-of-fold numbers honest, as an error rather than a comment."""
    pid = PIDS_BY_FOLD[0]
    assert_heldout(pid, 0)  # its own fold is fine
    trained_folds = [f for f in range(5) if pid in fold_pids(f, "train")]
    assert trained_folds, "the fixture patient should appear in other folds' training sides"
    with pytest.raises(FoldAssignmentError, match="would not be out-of-fold"):
        assert_heldout(pid, trained_folds[0])


def test_resolve_fold_checkpoints_names_what_is_missing(tmp_path):
    (tmp_path / "fold0").mkdir()
    (tmp_path / "fold0" / "last.pt").write_bytes(b"stub")
    with pytest.raises(FileNotFoundError, match=r"fold1[\\/]last\.pt"):
        resolve_fold_checkpoints(tmp_path)
    found = resolve_fold_checkpoints(tmp_path, folds=[0])
    assert set(found) == {0}


def test_predict_oof_writes_one_pair_per_patient_from_its_own_fold(oof_cache, stub_checkpoints, tmp_path):
    run = predict_oof(
        stub_checkpoints,
        run_group="oof_stub",
        out_root=tmp_path / "pred",
        cache_dir=oof_cache,
        device="cpu",
        pids=list(PIDS_BY_FOLD.values()),
        table_path=tmp_path / "m2_oof_seg.csv",
    )

    assert len(run.patients) == 5
    assert {r.pid for r in run.patients} == set(PIDS_BY_FOLD.values())
    for result in run.patients:
        # the fold that predicted this patient is the fold that held it out
        assert result.fold == holdout_fold(result.pid)
        assert result.pid not in fold_pids(result.fold, "train")
        ed, es = result.paths
        assert ed.endswith("_frame01_pred.nii.gz")
        assert es.endswith("_frame12_pred.nii.gz")
        for name in result.paths:
            assert (run.out_dir / name).is_file()
        assert 0.0 <= result.dice["mean"] <= 1.0

    manifest = json.loads(run.manifest_path.read_text(encoding="utf-8"))
    assert manifest["n_patients"] == 5
    assert manifest["source"] == "oof:oof_stub"
    assert {entry["pid"]: entry["fold"] for entry in manifest["patients"]} == {
        pid: holdout_fold(pid) for pid in PIDS_BY_FOLD.values()
    }

    assert run.table_path is not None and run.table_path.is_file()
    header = run.table_path.read_text(encoding="utf-8").splitlines()[0]
    assert "LV_ED" in header and "RV_ES" in header

    summary = summarise_oof(run)
    assert set(summary) >= {"LV_ED", "LV_ES", "MYO_ED", "RV_ED", "RV_ES", "mean"}
    assert summary["mean"] > 0.5  # the stub predicts the same shape it is scored against
