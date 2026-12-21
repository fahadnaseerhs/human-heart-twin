"""The network, the transfer step, the training loop and the evaluation maths."""

from __future__ import annotations

import json

import numpy as np
import pytest
import torch
from tests.ecg.phantoms import shard_set

from hearttwin.ecg.model import XResNet1d, build_loss, build_model, count_parameters, load_encoder, swap_head
from hearttwin.ecg.spec import LENGTH, N_LEADS


def test_the_network_maps_twelve_leads_to_logits():
    model = build_model({"size": "r1d18", "target": "ptbxl5"})
    out = model(torch.zeros(2, N_LEADS, 1024))
    assert out.shape == (2, 5)
    assert count_parameters(model) > 0


def test_every_size_builds():
    for size in ("r1d18", "r1d34", "r1d50"):
        model = build_model({"size": size, "target": "code6"})
        assert model(torch.zeros(2, N_LEADS, 512)).shape == (2, 6)


def test_an_unknown_size_is_refused():
    with pytest.raises(ValueError):
        XResNet1d(size="r1d7")


def test_the_head_swap_keeps_the_encoder_and_changes_the_output():
    model = build_model({"size": "r1d18", "target": "code6"})
    before = {k: v.clone() for k, v in model.encoder_state().items()}
    swap_head(model, 5)
    model.eval()  # a forward pass in train mode would move the BatchNorm running stats
    with torch.no_grad():
        assert model(torch.zeros(2, N_LEADS, 512)).shape == (2, 5)
    after = model.encoder_state()
    assert set(before) == set(after)
    assert all(torch.equal(before[k], after[k]) for k in before)


def test_load_encoder_carries_pretrained_weights_across(tmp_path):
    """S12-11: this is the only difference between the control and the pretrained run."""
    donor = build_model({"size": "r1d18", "target": "code6"})
    for parameter in donor.parameters():
        with torch.no_grad():
            parameter.add_(0.01)
    checkpoint = tmp_path / "pre.pt"
    torch.save({"model_state": donor.state_dict(), "run_id": "abc123", "epoch": 14, "kind": "pretrain"}, checkpoint)

    fresh = build_model({"size": "r1d18", "target": "code6"})
    meta = load_encoder(fresh, checkpoint)
    assert meta["pretrained_run_id"] == "abc123"
    pairs = zip(fresh.encoder_state().values(), donor.encoder_state().values(), strict=True)
    assert all(torch.equal(a, b) for a, b in pairs)


def test_load_encoder_refuses_a_mismatched_architecture(tmp_path):
    donor = build_model({"size": "r1d18", "target": "code6"})
    checkpoint = tmp_path / "pre.pt"
    torch.save({"model_state": donor.state_dict()}, checkpoint)
    with pytest.raises(SystemExit):
        load_encoder(build_model({"size": "r1d34", "target": "code6"}), checkpoint)


def test_the_loss_is_multi_label_not_a_softmax():
    loss = build_loss({}, pos_weight=np.ones(5, dtype=np.float32))
    logits = torch.zeros(4, 5)
    both = torch.zeros(4, 5)
    both[:, 1] = 1.0
    both[:, 2] = 1.0  # MI and STTC together: a softmax could not represent this
    assert float(loss(logits, both)) > 0


# ------------------------------------------------------------------ loop ----


def _config(tmp_path, kind="control", target="ptbxl5", epochs=2):
    import yaml

    cfg = {
        "name": f"test_{kind}",
        "seed": 0,
        "run": {"kind": kind, "target": target},
        "model": {"size": "r1d18", "head_drop": 0.0},
        "optim": {"lr": 1e-3, "weight_decay": 0.0},
        "schedule": {"warmup_epochs": 1, "min_lr": 1e-6},
        "train": {"epochs": epochs, "batch_size": 4, "amp": False, "num_workers": 0, "grad_clip": 5.0},
        "data": {"window": 512, "wander_mv": 0.0, "lead_dropout": 0.0},
    }
    path = tmp_path / f"{kind}.yaml"
    path.write_text(yaml.safe_dump(cfg), encoding="utf-8")
    return path


@pytest.mark.slow
def test_the_loop_trains_and_writes_a_resumable_checkpoint(tmp_path):
    from hearttwin.ecg.train import train_from_config

    shards = shard_set(tmp_path / "shards", n=24)
    assignment = {1000 + i: ("val" if (i // 2) % 6 == 0 else "train") for i in range(24)}
    from hearttwin.ecg.splits import write_split

    split = write_split(tmp_path / "split.json", ptbxl=assignment)

    summary = train_from_config(
        config_path=_config(tmp_path),
        shards=shards,
        checkpoint_dir=tmp_path / "ckpt",
        split_path=split,
        log_mlflow=False,
        device="cpu",
    )
    assert summary["epochs_done"] == 2
    assert summary["leakage"]["leakage"] == "none"
    last = tmp_path / "ckpt" / "control" / "last.pt"
    assert last.exists()
    history = json.loads((tmp_path / "ckpt" / "control" / "history.json").read_text())
    assert [h["epoch"] for h in history] == [0, 1]


@pytest.mark.slow
def test_resume_auto_picks_up_where_it_stopped(tmp_path):
    """The Colab survival property, tested rather than hoped for."""
    from hearttwin.ecg.train import train_from_config

    shards = shard_set(tmp_path / "shards", n=24)
    from hearttwin.ecg.splits import write_split

    split = write_split(
        tmp_path / "split.json", ptbxl={1000 + i: ("val" if (i // 2) % 6 == 0 else "train") for i in range(24)}
    )
    kwargs = dict(shards=shards, checkpoint_dir=tmp_path / "ckpt", split_path=split, log_mlflow=False, device="cpu")

    train_from_config(config_path=_config(tmp_path, epochs=2), **kwargs)
    again = train_from_config(config_path=_config(tmp_path, epochs=4), resume="auto", **kwargs)
    assert again["epochs_done"] == 4
    history = json.loads((tmp_path / "ckpt" / "control" / "history.json").read_text())
    assert [h["epoch"] for h in history] == [0, 1, 2, 3]


@pytest.mark.slow
def test_a_target_mismatch_between_config_and_shards_is_refused(tmp_path):
    from hearttwin.ecg.train import train_from_config

    shards = shard_set(tmp_path / "shards", n=8, target="ptbxl5")
    with pytest.raises(SystemExit):
        train_from_config(
            config_path=_config(tmp_path, kind="pretrain", target="code6"),
            shards=shards,
            checkpoint_dir=tmp_path / "ckpt",
            log_mlflow=False,
            device="cpu",
        )


# ------------------------------------------------------------------ eval ----


def _predictions(name, n=200, seed=0, signal=1.0):
    rng = np.random.default_rng(seed)
    targets = np.zeros((n, 5), dtype=np.float32)
    targets[:, 1] = (rng.random(n) < 0.3).astype(np.float32)  # MI
    noise = rng.normal(0, 1, (n, 5))
    probabilities = 1 / (1 + np.exp(-(signal * targets * 2.5 + noise)))
    from hearttwin.ecg.eval import Predictions
    from hearttwin.ecg.spec import PTBXL_SUPERCLASSES

    return Predictions(
        name=name,
        probabilities=probabilities.astype(np.float32),
        targets=targets,
        patient_ids=np.arange(n) // 2,  # two records per patient
        labels=list(PTBXL_SUPERCLASSES),
        run_id=f"run-{name}",
    )


def test_auc_table_reports_a_ci_that_brackets_the_point_estimate():
    from hearttwin.ecg.eval import auc_table

    table = auc_table(_predictions("m", n=240), n_bootstrap=120)
    mi = table["MI"]
    lo, hi = mi["ci"]
    assert lo <= mi["auc"] <= hi
    assert 0.5 < mi["auc"] <= 1.0
    assert table["macro"]["auc"] > 0.0
    assert table["n_patients"] == 120


def test_a_label_with_one_class_present_scores_nan_not_half():
    from hearttwin.ecg.eval import auc_table

    table = auc_table(_predictions("m", n=80), n_bootstrap=20)
    assert table["NORM"]["auc"] is None  # all-zero column


def test_the_bootstrap_resamples_patients_not_records():
    """Two records per patient must not be counted as two independent draws."""
    from hearttwin.ecg.eval import _patient_resample

    patients = np.repeat(np.arange(50), 2)
    rows = _patient_resample(patients, np.random.default_rng(0))
    drawn = patients[rows]
    counts = np.bincount(drawn, minlength=50)
    assert set(counts.tolist()) != {2}          # some patients drawn more than once
    assert (counts % 2 == 0).all()              # and always as whole patients


def test_paired_difference_favours_the_better_model():
    from hearttwin.ecg.eval import paired_difference

    control = _predictions("control", n=400, seed=1, signal=0.4)
    pretrained = _predictions("pretrained", n=400, seed=1, signal=2.0)
    difference = paired_difference(control, pretrained, label="MI", n_bootstrap=200)
    assert difference["MI"]["delta_auc"] > 0
    assert difference["MI"]["favours"] == "pretrained"


def test_paired_difference_refuses_different_row_sets():
    from hearttwin.ecg.eval import paired_difference

    with pytest.raises(SystemExit):
        paired_difference(_predictions("a", n=100, seed=1), _predictions("b", n=100, seed=2))


def test_the_operating_point_and_calibration_report_real_numbers():
    from hearttwin.ecg.eval import calibration, choose_threshold, operating_point

    predictions = _predictions("m", n=300, seed=3)
    scores, truth = predictions.column("MI")
    threshold = choose_threshold(scores, truth)
    point = operating_point(predictions, "MI", threshold, n_bootstrap=100)
    assert 0.0 <= point["sensitivity"] <= 1.0 and 0.0 <= point["specificity"] <= 1.0
    assert point["sensitivity_ci"][0] <= point["sensitivity"] <= point["sensitivity_ci"][1]
    curve = calibration(predictions, "MI")
    assert 0.0 <= curve["brier"] <= 1.0 and curve["curve"]


def test_the_markdown_table_has_a_row_per_model():
    from hearttwin.ecg.eval import auc_table, markdown_table
    from hearttwin.ecg.spec import PTBXL_SUPERCLASSES

    tables = [auc_table(_predictions(name, n=120, seed=i), n_bootstrap=20) for i, name in enumerate(("a", "b"))]
    text = markdown_table(tables, list(PTBXL_SUPERCLASSES))
    assert text.count("\n") == 3
    assert "| a |" in text and "| b |" in text


def test_a_window_longer_than_the_record_is_refused(tmp_path):
    from hearttwin.ecg.dataset import EcgShardDataset
    from hearttwin.ecg.shards import ShardReader

    root = shard_set(tmp_path / "shards", n=4)
    with pytest.raises(ValueError):
        EcgShardDataset(reader=ShardReader(root), window=LENGTH * 2)


# ------------------------------------------------------- early stopping (C10) ----


def test_early_stop_point_selects_the_argmax_and_halts_after_patience():
    from hearttwin.ecg.train import early_stop_point

    curve = [0.80, 0.85, 0.90, 0.89, 0.88, 0.87, 0.86, 0.85, 0.84, 0.83]
    selected, stopped = early_stop_point(curve, patience=3)
    assert selected == 2, "the model is the best epoch"
    assert stopped == 5, "three epochs without improvement after index 2"


def test_early_stop_point_runs_to_the_end_when_it_keeps_improving():
    from hearttwin.ecg.train import early_stop_point

    selected, stopped = early_stop_point([0.80, 0.85, 0.90, 0.95], patience=3)
    assert (selected, stopped) == (3, None)


def test_a_tiny_improvement_does_not_reset_the_patience_clock():
    """min_delta guards the clock; the selected epoch is still the plain argmax."""
    from hearttwin.ecg.train import early_stop_point

    curve = [0.90, 0.9001, 0.9002, 0.9003]
    selected, stopped = early_stop_point(curve, patience=2, min_delta=0.01)
    assert stopped == 2, "improvements below min_delta must not keep it going"
    assert selected == 2, "but the best epoch seen by then is still the model"


def test_early_stop_point_rejects_an_empty_curve():
    from hearttwin.ecg.train import early_stop_point

    with pytest.raises(ValueError):
        early_stop_point([], patience=3)


@pytest.mark.slow
def test_training_stops_early_and_writes_the_selected_epoch_as_last(tmp_path):
    """The rule must leave `last.pt` holding the selected model, so nothing downstream changes."""
    import torch
    import yaml

    from hearttwin.ecg.splits import write_split
    from hearttwin.ecg.train import train_from_config

    shards = shard_set(tmp_path / "shards", n=24)
    split = write_split(
        tmp_path / "split.json", ptbxl={1000 + i: ("val" if (i // 2) % 6 == 0 else "train") for i in range(24)}
    )
    cfg = {
        "name": "es", "seed": 0,
        "run": {"kind": "control", "target": "ptbxl5"},
        "model": {"size": "r1d18", "head_drop": 0.0},
        "optim": {"lr": 1e-3, "weight_decay": 0.0},
        "schedule": {"warmup_epochs": 1, "min_lr": 1e-6},
        "train": {"epochs": 12, "batch_size": 4, "amp": False, "num_workers": 0, "grad_clip": 5.0},
        "data": {"window": 512, "wander_mv": 0.0, "lead_dropout": 0.0},
        "early_stopping": {"enabled": True, "patience": 2, "min_delta": 0.001, "restore_best": True},
    }
    path = tmp_path / "es.yaml"
    path.write_text(yaml.safe_dump(cfg), encoding="utf-8")

    summary = train_from_config(
        config_path=path, shards=shards, checkpoint_dir=tmp_path / "ckpt",
        split_path=split, log_mlflow=False, device="cpu",
    )
    assert summary["epochs_done"] < 12, "patience 2 on a tiny set should halt early"
    assert summary["early_stopped"] is True
    assert "early stopping" in summary["selection"]

    chosen = tmp_path / "ckpt" / "control" / "last.pt"
    best = tmp_path / "ckpt" / "control" / "best.pt"
    a = torch.load(chosen, map_location="cpu", weights_only=False)
    b = torch.load(best, map_location="cpu", weights_only=False)
    assert a["epoch"] == b["epoch"] == summary["selected_epoch"] - 1
    assert all(torch.equal(a["model_state"][k], b["model_state"][k]) for k in a["model_state"])


def test_thresholds_are_parsed_per_model_with_an_optional_shared_default():
    """One number for three models would score them at three different ROC points."""
    from hearttwin.ecg.eval import parse_thresholds

    per_model, shared = parse_thresholds(["control=0.404", "pretrained_78k=0.299"])
    assert per_model == {"control": 0.404, "pretrained_78k": 0.299}
    assert shared is None

    per_model, shared = parse_thresholds(["0.5"])
    assert per_model == {} and shared == 0.5

    assert parse_thresholds(None) == ({}, None)


def test_a_malformed_threshold_is_refused():
    from hearttwin.ecg.eval import parse_thresholds

    with pytest.raises(SystemExit):
        parse_thresholds(["control=high"])
    with pytest.raises(SystemExit):
        parse_thresholds(["banana"])
