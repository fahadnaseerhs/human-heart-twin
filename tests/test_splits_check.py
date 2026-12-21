"""The splits check must work where the raw ACDC is absent -- i.e. on Colab.

Before 2026-12-15 `hearttwin.splits.check` read every patient's `Info.cfg` from
`HEARTTWIN_DATA` and died with `FileNotFoundError` when that directory was the empty
placeholder the Colab notebook creates on purpose. The fold-0 run therefore lost its
independent splits check, and nothing failed loudly enough to notice.
"""

from __future__ import annotations

import numpy as np
import pytest

from hearttwin.splits import check
from hearttwin.splits.make_splits import TRAIN_IDS


def test_groups_from_raw_returns_none_when_the_dataset_is_absent(tmp_path, monkeypatch):
    monkeypatch.setenv("HEARTTWIN_DATA", str(tmp_path))
    assert check.groups_from_raw() is None


def test_groups_from_raw_returns_none_without_the_variable(monkeypatch):
    monkeypatch.delenv("HEARTTWIN_DATA", raising=False)
    assert check.groups_from_raw() is None


def test_groups_from_cache_returns_none_when_a_patient_is_missing(tmp_path, monkeypatch):
    directory = tmp_path / "seg_1p50mm"
    directory.mkdir()
    np.savez(directory / f"{TRAIN_IDS[0]}.npz", group="NOR")
    monkeypatch.setattr(check, "cache_dir", lambda *a, **k: directory)
    assert check.groups_from_cache() is None


def test_groups_from_cache_reads_every_patient(tmp_path, monkeypatch):
    directory = tmp_path / "seg_1p50mm"
    directory.mkdir()
    for pid in TRAIN_IDS:
        np.savez(directory / f"{pid}.npz", group="NOR")
    monkeypatch.setattr(check, "cache_dir", lambda *a, **k: directory)
    groups = check.groups_from_cache()
    assert groups is not None
    assert set(groups) == set(TRAIN_IDS)


def test_main_still_passes_with_no_group_source_at_all(tmp_path, monkeypatch, capsys):
    """The structural checks do not need a group label, so they must still run."""
    monkeypatch.setenv("HEARTTWIN_DATA", str(tmp_path))
    monkeypatch.setattr(check, "groups_from_cache", lambda: None)
    assert check.main() == 0
    out = capsys.readouterr().out
    assert "class balance: SKIPPED" in out
    assert "structural checks ran" in out


def test_main_uses_the_cache_when_the_raw_data_is_gone(tmp_path, monkeypatch, capsys):
    """The Colab situation: an empty HEARTTWIN_DATA and a complete prepared cache."""
    monkeypatch.setenv("HEARTTWIN_DATA", str(tmp_path))
    real = check.groups_from_cache()
    if real is None:
        pytest.skip("no prepared cache on this machine")
    assert check.main() == 0
    assert "groups from the prepared cache" in capsys.readouterr().out
