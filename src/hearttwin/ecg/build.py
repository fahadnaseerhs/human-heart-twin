"""Turning raw downloads into shards (S12-02, S12-03, S12-05).

Both builders are **resumable by source unit** — a CODE part, or the whole of
PTB-XL — and both write the same shard format, so the training code cannot tell
which dataset it is reading except by ``meta.source``.

The CODE builder is the one that matters for the 46 GB: it streams a part in
row batches, converts, writes, records the part as done, and never holds more
than a batch in memory. Run it eighteen times or once; the result is the same.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Sequence

import numpy as np

from hearttwin.ecg.spec import CODE_LABELS, LENGTH, PTBXL_SUPERCLASSES, SAMPLE_RATE


def _progress_line(done: int, total: int, label: str) -> None:
    print(f"  {label}: {done:,}/{total:,} ({100.0 * done / max(total, 1):.1f}%)", flush=True)


def shard_code15(
    parts: Sequence[str | Path],
    exams_csv: str | Path,
    out: str | Path,
    batch: int = 256,
    shard_rows: int | None = None,
    limit_per_part: int = 0,
) -> dict[str, Any]:
    """Convert CODE-15% parts into a shard set.

    `parts` are the HDF5 files, in any order and any number: starting with four
    of the eighteen is the module note's own recommendation, and adding the rest
    later appends to the same shard set without touching what is there.

    Each record passes :func:`~hearttwin.ecg.code15.valid_bounds` first, so the
    zero padding is measured rather than assumed, and the bounds are stored
    beside the record.
    """

    from hearttwin.ecg.code15 import iter_part, load_exams_csv, probe_part, valid_bounds
    from hearttwin.ecg.preprocess import to_common
    from hearttwin.ecg.shards import DEFAULT_SHARD_ROWS, ShardWriter, read_progress
    from hearttwin.utils import git_state

    exams = load_exams_csv(exams_csv)
    by_exam = exams.set_index("exam_id")
    commit, _ = git_state()

    report: dict[str, Any] = {"parts": {}, "padded": 0, "unlabelled": 0, "dead": 0}
    with ShardWriter(
        out,
        source="code15",
        target="code6",
        shard_rows=shard_rows or DEFAULT_SHARD_ROWS,
        commit=commit,
        notes={"exams_csv": str(exams_csv), "sample_rate_native": SAMPLE_RATE, "resampled": False},
    ) as writer:
        for part in parts:
            part = Path(part)
            unit = part.name
            if writer.done(unit):
                print(f"{unit}: already written, skipping")
                continue
            keys = probe_part(part)
            print(f"{unit}: {keys.n_exams:,} exams, keys {keys.tracings!r}/{keys.exam_id!r}, dtype {keys.dtype}")
            written = padded = unlabelled = dead = 0
            for traces, exam_ids, offset in iter_part(part, batch=batch, keys=keys):
                for row in range(traces.shape[0]):
                    if limit_per_part and written >= limit_per_part:
                        break
                    exam_id = int(exam_ids[row])
                    if exam_id not in by_exam.index:
                        unlabelled += 1
                        continue
                    meta = by_exam.loc[exam_id]
                    trace = traces[row]
                    start, stop = valid_bounds(trace)
                    if stop - start < SAMPLE_RATE:  # under a second of signal: a dead record
                        dead += 1
                        continue
                    if start > 0 or stop < LENGTH:
                        padded += 1
                    common, bounds = to_common(trace, SAMPLE_RATE, (start, stop), already_400hz=True)
                    writer.add(
                        common,
                        record_id=exam_id,
                        patient_id=int(meta["patient_id"]),
                        labels=[float(meta[name]) for name in CODE_LABELS],
                        bounds=bounds,
                        source="code15",
                    )
                    written += 1
                if limit_per_part and written >= limit_per_part:
                    break
                if offset and offset % (batch * 20) == 0:
                    _progress_line(offset, keys.n_exams, unit)
            detail = {"written": written, "padded": padded, "unlabelled": unlabelled, "dead": dead}
            writer.mark_done(unit, detail)
            report["parts"][unit] = detail
            report["padded"] += padded
            report["unlabelled"] += unlabelled
            report["dead"] += dead
            print(f"{unit}: wrote {written:,} ({padded:,} padded, {unlabelled:,} unlabelled, {dead:,} dead); "
                  f"shard set now {writer.n_records:,}")
        report["n_records"] = writer.n_records
        report["dropped_nonfinite"] = writer.dropped

    # Report over the WHOLE shard set, not just the parts this call converted.
    #
    # The notebook calls this once per part, so `report["parts"]` holds one entry and
    # `report["padded"]` counts one part -- while `n_records` is the writer's running total over
    # every part ever written. Dividing one by the other gave `padded_fraction` 0.0098 for a set
    # that is 62% padded (seen 2026-12-10, after the 18-part run). A derived number in a file
    # named `build_report.json` will be quoted; a wrong one must not sit there.
    #
    # The per-part detail is already accumulated in progress.json, so the totals come from there.
    detail = (read_progress(out).get("detail") or {})
    totals = {"padded": 0, "unlabelled": 0, "dead": 0, "written": 0}
    for unit in detail.values():
        for key in totals:
            totals[key] += int(unit.get(key, 0))
    report["parts_this_call"] = sorted(report.pop("parts", {}))
    report["parts_in_set"] = sorted(detail)
    report["n_parts_in_set"] = len(detail)
    report.update({f"{k}_this_call": report.pop(k, 0) for k in ("padded", "unlabelled", "dead")})
    report.update(totals)
    report["padded_fraction"] = totals["padded"] / max(totals["written"], 1)
    (Path(out) / "build_report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    return report


def shard_ptbxl(
    root: str | Path,
    out: str | Path,
    shard_rows: int | None = None,
    limit: int = 0,
) -> dict[str, Any]:
    """Convert PTB-XL into a shard set, resampled 500 Hz -> 400 Hz (S12-05).

    PTB-XL records are 10 s, so after resampling they are 4000 samples and get
    48 samples of padding to reach 4096 — 1.2% of the window, against CODE's
    32% for a 7-second record. Both are recorded in the index the same way.
    """
    from hearttwin.ecg.preprocess import to_common
    from hearttwin.ecg.ptbxl import load_records, read_waveform, role_of, summarise
    from hearttwin.ecg.shards import DEFAULT_SHARD_ROWS, ShardWriter
    from hearttwin.utils import git_state

    root = Path(root)
    records = load_records(root)
    if limit:
        records = records[:limit]
    commit, _ = git_state()
    counts = summarise(records)
    print(f"PTB-XL: {counts['n_records']:,} labelled records from {counts['n_patients']:,} patients")

    with ShardWriter(
        out,
        source="ptbxl",
        target="ptbxl5",
        shard_rows=shard_rows or DEFAULT_SHARD_ROWS,
        commit=commit,
        notes={"root": str(root), "resampled_from_hz": 500, "folds": "1-8 train, 9 val, 10 test", **counts},
    ) as writer:
        unit = "ptbxl_v1.0.3"
        if writer.done(unit):
            print("PTB-XL already written, skipping")
        else:
            for position, record in enumerate(records):
                signal, rate = read_waveform(record, root)
                common, bounds = to_common(signal, rate)
                writer.add(
                    common,
                    record_id=record.ecg_id,
                    patient_id=record.patient_id,
                    labels=[float(v) for v in record.labels],
                    bounds=bounds,
                    source="ptbxl",
                    fold=record.fold,
                )
                if position and position % 2000 == 0:
                    _progress_line(position, len(records), "ptbxl")
            writer.mark_done(unit, {"written": writer.n_records})
        total = writer.n_records

    report = {
        "n_records": total,
        **counts,
        "roles": {role: sum(1 for r in records if role_of(r.fold) == role) for role in ("train", "val", "test")},
        "prevalence": {
            name: float(np.mean([r.labels[i] for r in records]))
            for i, name in enumerate(PTBXL_SUPERCLASSES)
        },
    }
    (Path(out) / "build_report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    return report
