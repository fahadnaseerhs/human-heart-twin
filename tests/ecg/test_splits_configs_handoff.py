"""The split and its assertion, the recipe guardrail, and the Colab handoff."""

from __future__ import annotations

import json

import pandas as pd
import pytest

from hearttwin.config import load_config
from hearttwin.ecg.splits import (
    assert_index_clean,
    attach_role,
    class_balance,
    code_split,
    read_split,
    write_split,
)

REPO_CONFIGS = "configs/ecg"


def test_code_split_is_stable_and_by_patient():
    patients = list(range(5000))
    first = code_split(patients, val_fraction=0.02)
    second = code_split(patients, val_fraction=0.02)
    assert first == second                                   # reproducible without a stored seed
    share = sum(1 for v in first.values() if v == "val") / len(first)
    assert 0.01 < share < 0.04


def test_adding_patients_does_not_move_the_ones_already_placed():
    """A hash, not a shuffle: adding CODE parts later must not reshuffle the split."""
    first = code_split(range(1000))
    grown = code_split(range(2000))
    assert all(grown[pid] == role for pid, role in first.items())


def test_the_leakage_assertion_catches_a_patient_on_both_sides():
    index = pd.DataFrame({
        "patient_id": [1, 1, 2, 3],
        "role": ["train", "val", "train", "val"],
        "record_id": [10, 11, 12, 13],
    })
    with pytest.raises(AssertionError, match="more than one role"):
        assert_index_clean(index)


def test_a_clean_index_reports_its_counts():
    index = pd.DataFrame({
        "patient_id": [1, 1, 2, 3],
        "role": ["train", "train", "train", "val"],
        "record_id": [10, 11, 12, 13],
    })
    summary = assert_index_clean(index)
    assert summary["n_patients"] == 3
    assert summary["roles"] == {"train": 3, "val": 1}
    assert summary["leakage"] == "none"


def test_attach_role_and_class_balance():
    index = pd.DataFrame({"patient_id": [1, 2], "record_id": [1, 2], "MI": [1.0, 0.0]})
    rolled = attach_role(index, {1: "val"})
    assert rolled["role"].tolist() == ["val", "train"]
    assert class_balance(index, ["MI"]) == {"MI": 0.5}


def test_the_split_file_round_trips(tmp_path):
    path = write_split(tmp_path / "ecg_v1.json", code={1: "train", 2: "val"}, ptbxl={10: "test"})
    payload = read_split(path)
    assert payload["code15"]["roles"] == {1: "train", 2: "val"}
    assert payload["ptbxl"]["roles"] == {10: "test"}
    assert payload["code15"]["split_by"] == "patient_id"


def test_a_missing_split_file_says_how_to_build_it(tmp_path):
    with pytest.raises(SystemExit, match="hearttwin ecg split"):
        read_split(tmp_path / "absent.json")


# -------------------------------------------------- the recipe guardrail ----


def test_the_control_and_the_finetune_differ_only_where_they_are_allowed_to():
    """C09's experiment is one difference. If the recipes drift, the claim is void."""
    control = load_config(f"{REPO_CONFIGS}/control_ptbxl.yaml")
    finetune = load_config(f"{REPO_CONFIGS}/finetune_ptbxl.yaml")
    allowed = {"name", "run", "init"}
    for key in set(control) | set(finetune):
        if key in allowed:
            continue
        assert control.get(key) == finetune.get(key), f"recipe drift in block {key!r}"
    assert control["run"]["kind"] == "control" and finetune["run"]["kind"] == "finetune"
    assert control["run"]["target"] == finetune["run"]["target"] == "ptbxl5"


def test_the_pretrain_config_targets_the_six_code_labels():
    pretrain = load_config(f"{REPO_CONFIGS}/pretrain_code15.yaml")
    assert pretrain["run"]["kind"] == "pretrain"
    assert pretrain["run"]["target"] == "code6"


def test_every_config_fixes_its_epochs():
    """M2-Q02's rule, carried to this arm: fixed epochs, last checkpoint."""
    for name in ("pretrain_code15", "control_ptbxl", "finetune_ptbxl"):
        cfg = load_config(f"{REPO_CONFIGS}/{name}.yaml")
        assert int(cfg["train"]["epochs"]) > 0


# --------------------------------------------------------------- handoff ----


def _run_folder(tmp_path, epochs_done=2, epochs=2, dirty=False):
    import torch

    folder = tmp_path / "control"
    folder.mkdir(parents=True)
    summary = {
        "run_id": "abc", "kind": "control", "target": "ptbxl5", "commit": "deadbee", "dirty": dirty,
        "epochs": epochs, "epochs_done": epochs_done, "n_train": 100, "n_val": 20,
        "final_val_auc_macro": 0.91, "best_val_auc_macro": 0.92,
        "leakage": {"leakage": "none"}, "init": "scratch", "wall_clock_s": 600.0,
        "device": "cuda", "shards": "/content/shards", "config": {"train": {"epochs": epochs}},
    }
    (folder / "summary.json").write_text(json.dumps(summary), encoding="utf-8")
    (folder / "history.json").write_text(
        json.dumps([{"epoch": i, "loss": 0.5, "auc_macro": 0.9} for i in range(epochs_done)]), encoding="utf-8"
    )
    torch.save({"model_state": {}, "kind": "control", "run_id": "abc", "epoch": epochs_done - 1}, folder / "last.pt")
    return folder


def test_export_handoff_writes_the_vault_block(tmp_path):
    from hearttwin.ecg.handoff import export_handoff, handoff_markdown

    folder = _run_folder(tmp_path)
    path = export_handoff(folder)
    payload = json.loads(path.read_text(encoding="utf-8"))
    assert payload["run_id"] == "abc" and payload["leakage"] == "none"
    text = handoff_markdown(payload)
    assert "control" in text and "0.9100" in text
    assert "not a result" in text


def test_import_run_copies_the_files_and_reports_no_problems(tmp_path):
    from hearttwin.ecg.handoff import import_run

    folder = _run_folder(tmp_path)
    result = import_run(folder, destination=tmp_path / "imported", log_mlflow=False)
    assert result["problems"] == ["none"]
    assert (tmp_path / "imported" / "last.pt").exists()
    assert (tmp_path / "imported" / "handoff.json").exists()


def test_import_run_flags_an_incomplete_run(tmp_path):
    from hearttwin.ecg.handoff import import_run

    folder = _run_folder(tmp_path, epochs_done=7, epochs=30)
    result = import_run(folder, destination=tmp_path / "imported", log_mlflow=False)
    assert any("incomplete" in p for p in result["problems"])


def test_import_run_flags_a_dirty_tree(tmp_path):
    from hearttwin.ecg.handoff import import_run

    folder = _run_folder(tmp_path, dirty=True)
    result = import_run(folder, destination=tmp_path / "imported", log_mlflow=False)
    assert any("dirty" in p for p in result["problems"])


def test_import_run_refuses_an_incomplete_folder(tmp_path):
    from hearttwin.ecg.handoff import import_run

    folder = tmp_path / "empty"
    folder.mkdir()
    with pytest.raises(SystemExit, match="missing"):
        import_run(folder, destination=tmp_path / "imported", log_mlflow=False)


# --------------------------------------------------- C10: retrospective selection ----


def _finished_run(tmp_path, name, curve):
    """An imported run folder: history, summary, and both checkpoints."""
    import torch

    folder = tmp_path / name
    folder.mkdir(parents=True)
    (folder / "history.json").write_text(
        json.dumps([{"epoch": i, "loss": 1.0 - i / 100, "auc_macro": v} for i, v in enumerate(curve)]),
        encoding="utf-8",
    )
    (folder / "summary.json").write_text(
        json.dumps({"kind": "control", "epochs": len(curve), "epochs_done": len(curve),
                    "final_val_auc_macro": curve[-1], "n_train": 100}),
        encoding="utf-8",
    )
    for file in ("last.pt", "best.pt"):
        torch.save({"model_state": {}, "kind": "control"}, folder / file)
    return folder


def test_reselect_records_the_best_epoch_and_names_best_pt(tmp_path):
    """A finished fixed-budget run is reinterpretable under early stopping without retraining."""
    from hearttwin.ecg.handoff import reselect

    curve = [0.80, 0.85, 0.91, 0.90, 0.89, 0.88, 0.87, 0.86, 0.85, 0.84]
    summary = reselect(_finished_run(tmp_path, "control", curve), patience=3)
    assert summary["selected_epoch"] == 3
    assert summary["would_have_stopped_at_epoch"] == 6
    assert summary["model_file"] == "best.pt"
    assert "retrospectively" in summary["selection"]


def test_reselect_refuses_a_run_that_was_still_improving(tmp_path):
    """Patience never expired, so the rule cannot be applied after the fact — it must be retrained."""
    from hearttwin.ecg.handoff import reselect

    with pytest.raises(SystemExit, match="still improving"):
        reselect(_finished_run(tmp_path, "rising", [0.80, 0.85, 0.90, 0.95]), patience=3)


def test_resolve_checkpoint_follows_the_recorded_model(tmp_path):
    from hearttwin.ecg.eval import resolve_checkpoint
    from hearttwin.ecg.handoff import reselect

    folder = _finished_run(tmp_path, "control", [0.80, 0.91, 0.90, 0.89, 0.88, 0.87, 0.86])
    reselect(folder, patience=3)
    assert resolve_checkpoint(folder).name == "best.pt"


def test_resolve_checkpoint_refuses_a_folder_with_no_recorded_model(tmp_path):
    from hearttwin.ecg.eval import resolve_checkpoint

    folder = _finished_run(tmp_path, "control", [0.80, 0.91, 0.90])
    with pytest.raises(SystemExit, match="reselect"):
        resolve_checkpoint(folder)


def test_resolve_checkpoint_warns_when_a_different_file_is_named(tmp_path, capsys):
    """Naming last.pt on a run whose model is best.pt must not pass silently."""
    from hearttwin.ecg.eval import resolve_checkpoint
    from hearttwin.ecg.handoff import reselect

    folder = _finished_run(tmp_path, "control", [0.80, 0.91, 0.90, 0.89, 0.88, 0.87, 0.86])
    reselect(folder, patience=3)
    assert resolve_checkpoint(folder / "last.pt").name == "last.pt"
    assert "records the model as best.pt" in capsys.readouterr().out
