"""The shard format, its resumability, and the dataset over it."""

from __future__ import annotations

import numpy as np
import pytest
from tests.ecg.phantoms import beat_train, shard_set

from hearttwin.ecg.dataset import EcgShardDataset, pos_weight, positions_for_role
from hearttwin.ecg.shards import ShardReader, ShardWriter, copy_to, read_meta, read_progress
from hearttwin.ecg.spec import LENGTH, N_LEADS


def test_a_shard_set_round_trips(tmp_path):
    root = shard_set(tmp_path / "shards", n=20)
    reader = ShardReader(root)
    assert len(reader) == 20
    assert reader.meta.source == "ptbxl" and reader.meta.target == "ptbxl5"
    trace = reader.trace(0)
    assert trace.shape == (LENGTH, N_LEADS) and trace.dtype == np.float32
    assert reader.labels(0).shape == (5,)


def test_float16_storage_costs_little_accuracy(tmp_path):
    """A z-scored signal survives float16 to about three decimal places."""
    root = tmp_path / "shards"
    from hearttwin.ecg.preprocess import to_common

    common, bounds = to_common(beat_train(), 400, already_400hz=True)
    with ShardWriter(root, source="ptbxl", target="ptbxl5", shard_rows=4) as writer:
        writer.add(common, record_id=1, patient_id=1, labels=[0, 0, 0, 0, 0], bounds=bounds)
    stored = ShardReader(root).trace(0)
    assert np.abs(stored - common).max() < 0.01


def test_the_writer_resumes_instead_of_restarting(tmp_path):
    """The property that makes a 46 GB conversion possible on a 12-hour runtime."""
    root = tmp_path / "shards"
    from hearttwin.ecg.preprocess import to_common

    common, bounds = to_common(beat_train(), 400, already_400hz=True)
    with ShardWriter(root, source="code15", target="code6", shard_rows=4) as writer:
        for i in range(3):
            writer.add(common, record_id=i, patient_id=i, labels=[0] * 6, bounds=bounds)
        writer.mark_done("part0")

    with ShardWriter(root, source="code15", target="code6", shard_rows=4) as writer:
        assert writer.done("part0")
        assert not writer.done("part1")
        assert writer.n_records == 3
        writer.add(common, record_id=99, patient_id=99, labels=[1] * 6, bounds=bounds)
        writer.mark_done("part1")

    assert read_meta(root).n_records == 4
    assert read_progress(root)["units"] == ["part0", "part1"]
    assert ShardReader(root).index["record_id"].tolist() == [0, 1, 2, 99]


def test_the_writer_refuses_to_mix_datasets(tmp_path):
    root = tmp_path / "shards"
    with ShardWriter(root, source="code15", target="code6", shard_rows=4) as writer:
        writer.mark_done("part0")
    with pytest.raises(SystemExit):
        ShardWriter(root, source="ptbxl", target="ptbxl5", shard_rows=4)


def test_a_nonfinite_record_is_dropped_not_stored(tmp_path):
    root = tmp_path / "shards"
    bad = np.full((LENGTH, N_LEADS), np.nan, dtype=np.float32)
    with ShardWriter(root, source="ptbxl", target="ptbxl5", shard_rows=4) as writer:
        assert writer.add(bad, record_id=1, patient_id=1, labels=[0] * 5) == -1
        assert writer.dropped == 1
    assert read_meta(root).n_records == 0


def test_copy_to_skips_what_is_already_there(tmp_path):
    root = shard_set(tmp_path / "shards", n=20)
    local = copy_to(root, tmp_path / "local")
    assert (local / "meta.json").exists()
    assert sorted(p.name for p in local.glob("shard_*.npy")) == sorted(p.name for p in root.glob("shard_*.npy"))
    copy_to(root, local)  # second call must not fail
    assert ShardReader(local).index.equals(ShardReader(root).index)


def test_the_dataset_returns_channels_first(tmp_path):
    root = shard_set(tmp_path / "shards", n=12)
    dataset = EcgShardDataset(reader=ShardReader(root), window=2048, train=True, seed=1)
    item = dataset[0]
    assert item["signal"].shape == (N_LEADS, 2048)
    assert item["label"].shape == (5,)
    assert np.isfinite(item["signal"]).all()


def test_training_crops_vary_and_validation_crops_do_not(tmp_path):
    root = shard_set(tmp_path / "shards", n=4)
    reader = ShardReader(root)
    train = EcgShardDataset(reader=reader, window=1024, train=True, seed=0)
    stable = EcgShardDataset(reader=reader, window=1024, train=False, seed=0)
    assert np.allclose(stable[0]["signal"], stable[0]["signal"])
    windows = {train[i]["signal"].tobytes() for i in range(4)}
    assert len(windows) == 4


def test_positions_for_role_uses_record_ids_for_ptbxl(tmp_path):
    root = shard_set(tmp_path / "shards", n=10)
    reader = ShardReader(root)
    assignment = {1000: "val", 1001: "val"}
    val = positions_for_role(reader, "val", assignment)
    assert val == [0, 1]


def test_pos_weight_is_above_one_for_a_rare_label(tmp_path):
    root = shard_set(tmp_path / "shards", n=30)
    weights = pos_weight(ShardReader(root))
    assert weights.shape == (5,)
    assert (weights >= 1.0).all() and (weights <= 20.0).all()


# ------------------------------------------------------- integrity checks ----


def test_a_healthy_shard_set_verifies(tmp_path):
    from hearttwin.ecg.shards import verify

    root = shard_set(tmp_path / "shards", n=20)
    report = verify(root, deep=True)
    assert report["ok"], report["problems"]
    assert report["shards"] == 2          # 20 records at 16 rows a shard
    assert report["n_records_index"] == 20


def test_every_shard_is_the_same_preallocated_size(tmp_path):
    """The property the Drive check relies on: the last shard is padded out like the rest."""
    import numpy as np

    from hearttwin.ecg.shards import DTYPE, expected_shard_bytes, shard_path
    from hearttwin.ecg.spec import LENGTH, N_LEADS

    root = shard_set(tmp_path / "shards", n=20)       # 16 + 4 rows
    expected = expected_shard_bytes(16)
    assert expected == 128 + 16 * LENGTH * N_LEADS * np.dtype(DTYPE).itemsize
    assert shard_path(root, 0).stat().st_size == shard_path(root, 1).stat().st_size == expected


def test_a_truncated_shard_is_caught_and_named_an_interrupted_copy(tmp_path):
    """The 2026-12-07 risk: a Drive sync that stops part way through a 10 GB copy."""
    from hearttwin.ecg.shards import shard_path, verify

    root = shard_set(tmp_path / "shards", n=20)
    victim = shard_path(root, 1)
    whole = victim.read_bytes()
    victim.write_bytes(whole[: len(whole) // 2])

    report = verify(root)
    assert not report["ok"]
    assert any("short" in problem and victim.name in problem for problem in report["problems"])


def test_a_missing_shard_is_caught(tmp_path):
    from hearttwin.ecg.shards import shard_path, verify

    root = shard_set(tmp_path / "shards", n=20)
    shard_path(root, 1).unlink()
    report = verify(root)
    assert not report["ok"]
    assert any("missing" in problem for problem in report["problems"])


def test_a_right_sized_but_empty_shard_is_caught_only_by_deep(tmp_path):
    """A file of the correct length full of zeros passes a size check and fails a read."""
    import numpy as np

    from hearttwin.ecg.shards import DTYPE, shard_path, verify
    from hearttwin.ecg.spec import LENGTH, N_LEADS

    root = shard_set(tmp_path / "shards", n=20)
    zeros = np.zeros((16, LENGTH, N_LEADS), dtype=DTYPE)
    np.save(shard_path(root, 0), zeros)

    assert verify(root)["ok"], "a size check cannot see this"
    deep = verify(root, deep=True)
    assert not deep["ok"]
    assert any("all zeros" in problem for problem in deep["problems"])


def test_verify_on_a_folder_that_is_not_a_shard_set_says_so(tmp_path):
    from hearttwin.ecg.shards import verify

    report = verify(tmp_path / "nothing")
    assert not report["ok"]
    assert "no meta.json" in report["problems"][0]


def test_the_build_report_counts_the_whole_set_not_just_this_call(tmp_path, monkeypatch):
    """The notebook shards one part per call, so the report must aggregate across calls.

    Seen 2026-12-10 after the 18-part run: `build_report.json` said `padded_fraction` 0.0098 for a
    shard set that is 62% padded, because it divided one part's padded count by the running total
    of every part. A derived number in a file called `build_report.json` gets quoted.
    """
    import json
    from pathlib import Path

    import numpy as np

    from hearttwin.ecg.build import shard_code15
    from hearttwin.ecg.spec import LENGTH, N_LEADS

    class FakePart:
        def __init__(self, name, n, padded):
            self.name, self.n, self.padded = name, n, padded

    def fake_probe(path):
        from hearttwin.ecg.code15 import PartKeys

        part = parts[Path(path).name]
        return PartKeys("tracings", "exam_id", part.n, (part.n, LENGTH, N_LEADS), "float32")

    def fake_iter(path, batch=256, keys=None):
        part = parts[Path(path).name]
        traces = np.zeros((part.n, LENGTH, N_LEADS), dtype=np.float32)
        rng = np.random.default_rng(0)
        for row in range(part.n):
            lo, hi = (581, 3515) if row < part.padded else (0, LENGTH)
            traces[row, lo:hi] = rng.normal(0, 1, (hi - lo, N_LEADS))
        yield traces, np.arange(part.n, dtype=np.int64) + 1000 * (1 + list(parts).index(Path(path).name)), 0

    parts = {"exams_part0.hdf5": FakePart("exams_part0.hdf5", 6, 4),
             "exams_part1.hdf5": FakePart("exams_part1.hdf5", 6, 1)}
    monkeypatch.setattr("hearttwin.ecg.code15.probe_part", fake_probe)
    monkeypatch.setattr("hearttwin.ecg.code15.iter_part", fake_iter)

    import pandas as pd

    rows = []
    for index, name in enumerate(parts):
        for row in range(parts[name].n):
            rows.append({"exam_id": row + 1000 * (index + 1), "patient_id": row,
                         **{label: 0.0 for label in ("1dAVb", "RBBB", "LBBB", "SB", "AF", "ST")}})
    csv = tmp_path / "exams.csv"
    pd.DataFrame(rows).to_csv(csv, index=False)

    out = tmp_path / "shards"
    for name in parts:                                   # one call per part, as the notebook does
        shard_code15(parts=[tmp_path / name], exams_csv=csv, out=out, shard_rows=8)

    report = json.loads((out / "build_report.json").read_text())
    assert report["n_parts_in_set"] == 2, report
    assert report["written"] == 12
    assert report["padded"] == 5                          # 4 + 1, across BOTH calls
    assert abs(report["padded_fraction"] - 5 / 12) < 1e-9
    assert report["padded_this_call"] == 1                # the last call alone


def test_a_sample_does_not_depend_on_how_many_workers_load_it(tmp_path):
    """Why raising num_workers is free: the data is identical, so the comparison is unaffected.

    Augmentation is seeded from (seed, sample index) rather than from a per-worker generator, so
    two workers, eight workers or none produce the same tensors. Without that, raising the worker
    count would silently change what the model saw and make runs incomparable.
    """
    import torch
    from torch.utils.data import DataLoader

    root = shard_set(tmp_path / "shards", n=32)
    reader = ShardReader(root)

    def batches(workers: int):
        loader = DataLoader(
            EcgShardDataset(reader=ShardReader(root), window=1024, train=True, seed=7),
            batch_size=8, shuffle=False, num_workers=workers,
        )
        return torch.cat([b["signal"] for b in loader])

    single = batches(0)
    assert torch.equal(single, batches(2)), "worker count changed the augmented data"
    _ = reader


def test_the_reader_serves_rows_without_pandas_lookups(tmp_path):
    """The columns are cached as numpy; `.iloc` per sample was ~34% of a sample's CPU time."""
    import numpy as np

    root = shard_set(tmp_path / "shards", n=24)
    reader = ShardReader(root)
    for position in (0, 5, 23):
        row = reader.index.iloc[position]
        assert reader.record_id(position) == int(row["record_id"])
        assert reader.patient_id(position) == int(row["patient_id"])
        assert reader.bounds(position) == (int(row["start"]), int(row["stop"]))
        assert np.array_equal(reader.labels(position),
                              np.asarray([row[n] for n in reader.meta.labels], dtype=np.float32))
