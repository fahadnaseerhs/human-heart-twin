"""M2-T2: the model, the loss, the learning-rate schedule and the config handling."""

from __future__ import annotations

import numpy as np
import pytest
import torch

from hearttwin.seg.model import build_loss, build_model, count_parameters, resolve_device
from hearttwin.seg.train import apply_overrides, flatten, load_config, lr_at

CONFIG = "configs/seg/unet_r34_dicece.yaml"


# ---- model and loss (S2-09, S2-10) --------------------------------------


@pytest.mark.slow
def test_model_has_four_classes_and_about_24m_parameters():
    model = build_model({"encoder": "resnet34", "encoder_weights": None, "in_channels": 1, "classes": 4})
    out = model(torch.zeros(2, 1, 64, 64))
    assert out.shape == (2, 4, 64, 64)
    assert 20e6 < count_parameters(model) < 30e6


def test_model_takes_one_input_channel():
    model = build_model({"encoder": "resnet18", "encoder_weights": None})
    assert model(torch.zeros(1, 1, 64, 64)).shape == (1, 4, 64, 64)


def test_loss_excludes_background_by_default():
    loss = build_loss({})
    assert loss.dice.include_background is False


def test_loss_is_lower_for_a_correct_prediction():
    loss = build_loss({})
    target = torch.zeros(1, 1, 32, 32, dtype=torch.long)
    target[0, 0, 8:24, 8:24] = 3

    right = torch.zeros(1, 4, 32, 32)
    right[0, 0] = 5.0
    right[0, 3, 8:24, 8:24] = 10.0
    right[0, 0, 8:24, 8:24] = 0.0

    wrong = torch.zeros(1, 4, 32, 32)
    wrong[0, 1] = 5.0

    assert float(loss(right, target)) < float(loss(wrong, target))


def test_loss_gradient_flows():
    loss = build_loss({})
    logits = torch.zeros(1, 4, 16, 16, requires_grad=True)
    target = torch.zeros(1, 1, 16, 16, dtype=torch.long)
    target[0, 0, 4:12, 4:12] = 2
    loss(logits, target).backward()
    assert logits.grad is not None
    assert torch.isfinite(logits.grad).all()


def test_resolve_device_honours_an_explicit_request():
    assert resolve_device("cpu").type == "cpu"
    assert resolve_device(None).type in {"cpu", "cuda"}


# ---- schedule (S2-11) ----------------------------------------------------


def test_warmup_rises_linearly_from_near_zero():
    steps = 10
    values = [lr_at(s, steps, 5, 150, 3e-4, 1e-6) for s in range(5 * steps)]
    assert values[0] < values[len(values) // 2] < values[-1]
    assert values[-1] == pytest.approx(3e-4, rel=1e-6)
    assert values[0] == pytest.approx(3e-4 / 50, rel=1e-6)


def test_cosine_decays_to_the_floor_by_the_last_step():
    steps, epochs = 10, 150
    final = lr_at(epochs * steps - 1, steps, 5, epochs, 3e-4, 1e-6)
    assert final == pytest.approx(1e-6, abs=2e-7)


def test_schedule_is_monotonic_after_warmup():
    steps, epochs, warmup = 10, 50, 5
    after = [lr_at(s, steps, warmup, epochs, 3e-4, 1e-6) for s in range(warmup * steps, epochs * steps)]
    assert all(b <= a + 1e-12 for a, b in zip(after, after[1:], strict=False))


def test_schedule_never_goes_below_the_floor_or_above_the_peak():
    values = [lr_at(s, 10, 5, 150, 3e-4, 1e-6) for s in range(0, 150 * 10, 7)]
    assert min(values) >= 1e-6 - 1e-12
    assert max(values) <= 3e-4 + 1e-12


# ---- config --------------------------------------------------------------


def test_the_baseline_config_matches_the_spec():
    cfg = load_config(CONFIG)
    assert cfg["model"]["encoder"] == "resnet34"
    assert cfg["model"]["encoder_weights"] == "imagenet"
    assert cfg["model"]["classes"] == 4
    assert cfg["loss"]["include_background"] is False
    assert cfg["optim"]["lr"] == pytest.approx(3e-4)
    assert cfg["optim"]["weight_decay"] == pytest.approx(1e-4)
    assert cfg["train"]["epochs"] == 150
    assert cfg["train"]["batch_size"] == 16
    assert cfg["train"]["grad_clip"] == 12
    assert cfg["schedule"]["warmup_epochs"] == 5
    assert cfg["data"]["target_spacing"] == 1.5
    assert cfg["data"]["patch"] == 224
    assert cfg["validate_every"] == 5
    assert cfg["seed"] == 0


def test_overrides_reach_into_nested_blocks():
    cfg = apply_overrides(load_config(CONFIG), {"train.epochs": "5", "model.encoder": "resnet18"})
    assert cfg["train"]["epochs"] == 5
    assert cfg["model"]["encoder"] == "resnet18"
    assert cfg["train"]["batch_size"] == 16  # untouched


def test_overrides_parse_types_not_just_strings():
    # Both keys exist in the config being overridden:  changes values, it does not add them.
    cfg = apply_overrides({"train": {"amp": True}, "optim": {"lr": 3e-4}},
                          {"train.amp": "false", "optim.lr": "1e-5"})
    assert cfg["train"]["amp"] is False
    assert cfg["optim"]["lr"] == pytest.approx(1e-5)


def test_flatten_gives_mlflow_friendly_keys():
    flat = flatten(load_config(CONFIG))
    assert flat["train.epochs"] == 150
    assert flat["model.encoder"] == "resnet34"
    assert all(not isinstance(v, dict) for v in flat.values())


# ---- end to end on fake data --------------------------------------------


def test_training_runs_end_to_end_and_the_loss_falls(tmp_path, fake_cache, train_pids, val_pids):
    """A real training loop over fake patients: config in, checkpoint out.

    Two epochs on tiny fakes proves the plumbing — the loader built from the
    fold list, the schedule, clipping, per-epoch checkpointing, and the
    validation reassembly into 3D per-patient Dice. It says nothing about the
    model.

    Every patient of fold 0 is faked, because `train_from_config` with no `pids`
    builds its dataset from the fold list and must find all of them. If only a
    few were cached the run would silently fall back to loading real ACDC data,
    which is exactly the trap this suite is meant to avoid.
    """
    from hearttwin.seg.train import train_from_config

    root, cache_root = fake_cache(train_pids + val_pids, n_slices=2, size=64)

    config = tmp_path / "tiny.yaml"
    config.write_text(
        "\n".join(
            [
                "name: tiny",
                "seed: 0",
                "validate_every: 2",
                "model: {encoder: resnet18, encoder_weights: null, in_channels: 1, classes: 4}",
                "loss: {include_background: false}",
                "optim: {lr: 1.0e-3, weight_decay: 1.0e-4}",
                "schedule: {warmup_epochs: 1, min_lr: 1.0e-6}",
                "train: {epochs: 2, batch_size: 16, amp: false, grad_clip: 12.0, num_workers: 0}",
                "data: {target_spacing: 1.5, patch: 64, jitter: 4}",
            ]
        ),
        encoding="utf-8",
    )

    import hearttwin.seg.train as train_module

    # cache_root is passed explicitly: the training run must never silently fall
    # back to the real cache, or this test would pass only on a machine that
    # happens to have the ACDC data prepared.
    summary = train_from_config(
        config_path=config,
        fold=0,
        data_root=root,
        device="cpu",
        log_mlflow=False,
        checkpoint_dir=tmp_path / "ckpt",
        overrides={},
        cache_root=cache_root,
    )

    assert summary["epochs"] == 2
    assert np.isfinite(summary["final_val_LV"])
    checkpoints = __import__("pathlib").Path(summary["checkpoints"])
    assert (checkpoints / "last.pt").exists()
    assert (checkpoints / "history.json").exists()
    assert (checkpoints / "val_per_patient.json").exists()
    assert train_module.DEFAULT_CHECKPOINT_DIR.name == "checkpoints"


def test_a_checkpoint_round_trips_through_load_checkpoint(tmp_path):
    from hearttwin.seg.infer import load_checkpoint

    model = build_model({"encoder": "resnet18", "encoder_weights": None})
    torch.save(
        {
            "model_state": model.state_dict(),
            "model_cfg": {"encoder": "resnet18", "encoder_weights": None},
            "run_id": "abc123",
            "target_spacing": 1.5,
        },
        tmp_path / "ck.pt",
    )
    restored, state = load_checkpoint(tmp_path / "ck.pt", "cpu")
    assert state["run_id"] == "abc123"
    with torch.no_grad():
        a = model(torch.zeros(1, 1, 64, 64))
        b = restored(torch.zeros(1, 1, 64, 64))
    assert torch.allclose(a, b)


# ------------------------------------------- `--set` must not fail silently ----


def test_an_override_for_a_key_that_does_not_exist_is_refused():
    """`--set epochs 1` reads as "one epoch" and is ignored: the trainer reads `train.epochs`.

    Caught 2026-12-16 in a plan that would have run 150 epochs believing it ran one. An override
    changes a value that is already written down, so an unknown path is a typo every time.
    """
    import pytest

    from hearttwin.config import apply_overrides

    cfg = {"train": {"epochs": 150, "batch_size": 16}, "optim": {"lr": 3e-4}}
    with pytest.raises(SystemExit, match="train.epochs"):
        apply_overrides(dict(cfg), {"epochs": "1"})
    with pytest.raises(SystemExit, match="optim.lr"):
        apply_overrides(dict(cfg), {"lr": "1e-5"})


def test_a_real_dotted_override_still_works():
    from hearttwin.config import apply_overrides

    cfg = apply_overrides({"train": {"epochs": 150}}, {"train.epochs": "1"})
    assert cfg["train"]["epochs"] == 1


def test_strict_can_be_turned_off_for_a_caller_that_adds_keys():
    from hearttwin.config import apply_overrides

    cfg = apply_overrides({"train": {"epochs": 150}}, {"brand.new": "7"}, strict=False)
    assert cfg["brand"]["new"] == 7
