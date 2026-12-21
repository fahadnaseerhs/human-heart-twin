"""The on-disk training format, and why it is not HDF5 on Google Drive.

The 46 GB of CODE-15% arrives as 18 HDF5 parts. Training directly from them
over Google Drive's FUSE mount does not work in practice: every batch is a
random read into a 2.7 GB file on a network filesystem, and a Colab session
spends its hour on I/O instead of on the GPU. So the parts are converted
**once** into shards:

* ``shard_NNNN.npy`` — a plain float16 memmap of shape ``(rows, 4096, 12)``.
  No compression, no container: ``np.load(mmap_mode='r')`` gives the operating
  system's page cache a file it can serve random rows from.
* ``index.csv`` — one row per record: where it lives, its patient id, its
  labels, and its valid sample bounds.
* ``meta.json`` — the representation the shards are in, so a reader can refuse
  a mismatch instead of training on the wrong thing.

float16 halves the bytes and costs nothing: the signal is z-scored, so it lives
in roughly [-8, 8], where float16 has about three decimal digits — far finer
than any ECG amplifier's resolution.

The writer is **resumable**. ``progress.json`` records the last fully written
source unit, so a Colab session that dies at part 11 of 18 restarts at part 11
rather than at the beginning. That one property is what makes a 46 GB
conversion possible on a runtime with a 12-hour ceiling.
"""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Iterable, Sequence

import numpy as np

from hearttwin.ecg.spec import LENGTH, N_LEADS, SAMPLE_RATE, label_names

#: Records per shard file. 8192 x 4096 x 12 x 2 bytes is about 805 MB, which
#: fits Drive's happier file sizes and copies to local disk in one chunk.
DEFAULT_SHARD_ROWS: int = 8192

DTYPE = np.float16
FORMAT_VERSION: int = 1


@dataclass
class ShardMeta:
    """What representation the shards hold. A reader checks this first."""

    source: str                      # 'code15' or 'ptbxl'
    target: str                      # 'code6' or 'ptbxl5'
    n_records: int = 0
    shard_rows: int = DEFAULT_SHARD_ROWS
    sample_rate: int = SAMPLE_RATE
    length: int = LENGTH
    n_leads: int = N_LEADS
    dtype: str = "float16"
    format_version: int = FORMAT_VERSION
    labels: list[str] = field(default_factory=list)
    commit: str = "unknown"
    created: str = ""
    notes: dict[str, Any] = field(default_factory=dict)

    def as_dict(self) -> dict[str, Any]:
        return asdict(self)


def _meta_path(root: Path) -> Path:
    return root / "meta.json"


def _index_path(root: Path) -> Path:
    return root / "index.csv"


def _progress_path(root: Path) -> Path:
    return root / "progress.json"


def shard_path(root: Path, number: int) -> Path:
    return root / f"shard_{number:04d}.npy"


def read_meta(root: str | Path) -> ShardMeta:
    root = Path(root)
    data = json.loads(_meta_path(root).read_text(encoding="utf-8"))
    known = {f for f in ShardMeta.__dataclass_fields__}
    return ShardMeta(**{k: v for k, v in data.items() if k in known})


def read_index(root: str | Path) -> "Any":
    """The shard index as a DataFrame."""
    import pandas as pd

    return pd.read_csv(_index_path(Path(root)))


def read_progress(root: str | Path) -> dict[str, Any]:
    """What the last writer finished. ``{}`` when nothing has been written."""
    path = _progress_path(Path(root))
    if not path.exists():
        return {}
    return json.loads(path.read_text(encoding="utf-8"))


class ShardWriter:
    """Append records to a shard set, resumably.

    Usage::

        with ShardWriter(root, source='code15', target='code6') as writer:
            if writer.done('exams_part3.hdf5'):
                continue
            for ...:
                writer.add(trace, record_id=..., patient_id=..., labels=..., bounds=...)
            writer.mark_done('exams_part3.hdf5')

    ``add`` writes straight into the open memmap; nothing is buffered in RAM
    beyond the current record. ``mark_done`` flushes the shard, the index and
    the progress file together, so a kill between units never leaves the index
    describing rows that are not on disk.
    """

    def __init__(
        self,
        root: str | Path,
        source: str,
        target: str,
        shard_rows: int = DEFAULT_SHARD_ROWS,
        commit: str = "unknown",
        notes: dict[str, Any] | None = None,
    ) -> None:
        from datetime import datetime, timezone

        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        self._labels = list(label_names(target))

        if _meta_path(self.root).exists():
            self.meta = read_meta(self.root)
            if self.meta.source != source or self.meta.target != target:
                raise SystemExit(
                    f"{self.root} already holds {self.meta.source}/{self.meta.target} shards; "
                    f"refusing to mix in {source}/{target}. Use a different directory."
                )
            if self.meta.shard_rows != shard_rows:
                shard_rows = self.meta.shard_rows
        else:
            self.meta = ShardMeta(
                source=source,
                target=target,
                shard_rows=shard_rows,
                labels=self._labels,
                commit=commit,
                created=datetime.now(timezone.utc).isoformat(timespec="seconds"),
                notes=dict(notes or {}),
            )

        self._rows: list[dict[str, Any]] = []
        if _index_path(self.root).exists():
            import pandas as pd

            self._rows = pd.read_csv(_index_path(self.root)).to_dict("records")
        self._n = len(self._rows)
        self.meta.n_records = self._n
        self._progress = read_progress(self.root)
        self._shard_rows = shard_rows
        self._open_number = -1
        self._open_array: np.ndarray | None = None
        self._dropped = 0

    # -------------------------------------------------------------- units --

    def done(self, unit: str) -> bool:
        """True when `unit` (a part filename, say) was fully written already."""
        return unit in set(self._progress.get("units", []))

    def mark_done(self, unit: str, extra: dict[str, Any] | None = None) -> None:
        units = list(self._progress.get("units", []))
        if unit not in units:
            units.append(unit)
        self._progress["units"] = units
        self._progress["n_records"] = self._n
        self._progress["dropped"] = self._dropped
        if extra:
            self._progress.setdefault("detail", {})[unit] = extra
        self.flush()

    # ------------------------------------------------------------- writing --

    def _array_for(self, index: int) -> tuple[np.ndarray, int]:
        number, row = divmod(index, self._shard_rows)
        if number != self._open_number:
            self._close_open()
            path = shard_path(self.root, number)
            if path.exists():
                self._open_array = np.load(path, mmap_mode="r+")
            else:
                self._open_array = np.lib.format.open_memmap(
                    path, mode="w+", dtype=DTYPE, shape=(self._shard_rows, LENGTH, N_LEADS)
                )
            self._open_number = number
        assert self._open_array is not None
        return self._open_array, row

    def _close_open(self) -> None:
        if self._open_array is not None:
            self._open_array.flush()
            del self._open_array
            self._open_array = None
            self._open_number = -1

    def add(
        self,
        trace: np.ndarray,
        record_id: int,
        patient_id: int,
        labels: Sequence[float],
        bounds: tuple[int, int] = (0, LENGTH),
        source: str | None = None,
        fold: int = -1,
    ) -> int:
        """Append one record in the common representation. Returns its global row."""
        trace = np.asarray(trace, dtype=np.float32)
        if trace.shape != (LENGTH, N_LEADS):
            raise ValueError(f"record {record_id}: expected ({LENGTH}, {N_LEADS}), got {trace.shape}")
        if len(labels) != len(self._labels):
            raise ValueError(f"record {record_id}: {len(labels)} labels, expected {len(self._labels)}")
        if not np.isfinite(trace).all():
            self._dropped += 1
            return -1

        index = self._n
        array, row = self._array_for(index)
        array[row] = trace.astype(DTYPE)
        start, stop = bounds
        entry = {
            "record_id": int(record_id),
            "patient_id": int(patient_id),
            "shard": index // self._shard_rows,
            "row": row,
            "start": int(start),
            "stop": int(stop),
            "padded": int(start > 0 or stop < LENGTH),
            "fold": int(fold),
            "source": source or self.meta.source,
        }
        for name, value in zip(self._labels, labels, strict=True):
            entry[name] = float(value)
        self._rows.append(entry)
        self._n += 1
        return index

    def flush(self) -> None:
        import pandas as pd

        self._close_open()
        self.meta.n_records = self._n
        _meta_path(self.root).write_text(json.dumps(self.meta.as_dict(), indent=2), encoding="utf-8")
        pd.DataFrame(self._rows).to_csv(_index_path(self.root), index=False)
        _progress_path(self.root).write_text(json.dumps(self._progress, indent=2), encoding="utf-8")

    # ----------------------------------------------------------- lifecycle --

    def __enter__(self) -> "ShardWriter":
        return self

    def __exit__(self, *exc: Any) -> None:
        self.flush()

    @property
    def n_records(self) -> int:
        return self._n

    @property
    def dropped(self) -> int:
        return self._dropped


class ShardReader:
    """Random access over a shard set, memory-mapped.

    Shards are opened lazily and kept open, so a worker touches each file once.
    ``copy_to`` exists for the Colab pattern: shards live in Drive, training
    reads them from local disk.
    """

    def __init__(self, root: str | Path) -> None:
        self.root = Path(root)
        if not _meta_path(self.root).exists():
            raise SystemExit(f"{self.root} is not a shard set: no meta.json. Build it with `hearttwin ecg shard`.")
        self.meta = read_meta(self.root)
        if self.meta.length != LENGTH or self.meta.n_leads != N_LEADS or self.meta.sample_rate != SAMPLE_RATE:
            raise SystemExit(
                f"{self.root} holds {self.meta.sample_rate} Hz x {self.meta.length} x {self.meta.n_leads}; "
                f"this build expects {SAMPLE_RATE} Hz x {LENGTH} x {N_LEADS}."
            )
        self.index = read_index(self.root)
        self._open: dict[int, np.ndarray] = {}

        # Columns as flat numpy arrays, built once.
        #
        # Every sample needs its shard, row, bounds and labels, and `DataFrame.iloc[i]` costs
        # 40-60 us a call because it builds a Series. Measured 2026-12-10: four such lookups were
        # ~34% of a training sample's CPU time -- more than reading the waveform itself. The
        # arrays give the same values for a few MB of memory, and the dataloader is what feeds
        # the GPU, so this is throughput.
        self._shard_of = self.index["shard"].to_numpy(dtype=np.int32)
        self._row_of = self.index["row"].to_numpy(dtype=np.int32)
        self._start = self.index["start"].to_numpy(dtype=np.int32)
        self._stop = self.index["stop"].to_numpy(dtype=np.int32)
        self._record_id = self.index["record_id"].to_numpy(dtype=np.int64)
        self._patient_id = self.index["patient_id"].to_numpy(dtype=np.int64)
        self._label_matrix = self.index[list(self.meta.labels)].to_numpy(dtype=np.float32)

    def __len__(self) -> int:
        return len(self.index)

    def shard(self, number: int) -> np.ndarray:
        array = self._open.get(number)
        if array is None:
            path = shard_path(self.root, number)
            if not path.exists():
                raise FileNotFoundError(f"{path} is missing but index.csv refers to it")
            array = np.load(path, mmap_mode="r")
            self._open[number] = array
        return array

    def trace(self, position: int) -> np.ndarray:
        """One record as float32 ``(4096, 12)``."""
        return np.asarray(
            self.shard(int(self._shard_of[position]))[int(self._row_of[position])], dtype=np.float32
        )

    def labels(self, position: int) -> np.ndarray:
        return self._label_matrix[position]

    def bounds(self, position: int) -> tuple[int, int]:
        return int(self._start[position]), int(self._stop[position])

    def record_id(self, position: int) -> int:
        return int(self._record_id[position])

    def patient_id(self, position: int) -> int:
        return int(self._patient_id[position])

def expected_shard_bytes(shard_rows: int) -> int:
    """Exact size of one shard file, header included.

    Shards are preallocated: `np.lib.format.open_memmap` writes the whole
    `(shard_rows, 4096, 12)` block up front, so **every** shard file in a set is the same size,
    the last one included. That makes truncation detectable to the byte, which is the one thing
    a copy to Google Drive can silently get wrong.
    """
    return 128 + shard_rows * LENGTH * N_LEADS * np.dtype(DTYPE).itemsize


def verify(root: str | Path, deep: bool = False) -> dict[str, Any]:
    """Check a shard set is complete and undamaged. Returns a report; never raises on a bad set.

    Checked: meta.json and index.csv parse; the index has as many rows as meta claims; every
    shard the index refers to exists; every shard file is exactly the preallocated size; the
    label columns are present. With `deep`, one record is read from every shard and checked for
    NaNs, which catches a file that is the right length but full of zeros or garbage.

    Written on 2026-12-07, after a Drive sync stalled part way through a 10 GB copy. A size
    comparison between two directories answers "did every file arrive"; this answers "is what
    arrived usable", which is the question that matters before an hour of GPU time.
    """
    root = Path(root)
    report: dict[str, Any] = {"root": str(root), "problems": [], "shards": 0, "bytes": 0, "ok": False}
    if not _meta_path(root).exists():
        report["problems"].append("no meta.json: this is not a shard set")
        return report
    try:
        meta = read_meta(root)
    except Exception as error:
        report["problems"].append(f"meta.json does not parse: {error}")
        return report
    report["source"] = meta.source
    report["target"] = meta.target
    report["n_records_meta"] = meta.n_records

    try:
        index = read_index(root)
    except Exception as error:
        report["problems"].append(f"index.csv does not parse: {error}")
        return report
    report["n_records_index"] = int(len(index))
    if len(index) != meta.n_records:
        report["problems"].append(
            f"meta.json says {meta.n_records:,} records, index.csv holds {len(index):,}"
        )
    missing_labels = [name for name in meta.labels if name not in index.columns]
    if missing_labels:
        report["problems"].append(f"index.csv is missing label column(s) {missing_labels}")

    expected = expected_shard_bytes(meta.shard_rows)
    report["expected_shard_bytes"] = expected
    wanted = sorted({int(number) for number in index["shard"]}) if len(index) else []
    report["shards_expected"] = len(wanted)
    for number in wanted:
        path = shard_path(root, number)
        if not path.exists():
            report["problems"].append(f"{path.name} is missing but index.csv refers to it")
            continue
        size = path.stat().st_size
        report["shards"] += 1
        report["bytes"] += size
        if size != expected:
            short = expected - size
            report["problems"].append(
                f"{path.name} is {size:,} bytes, expected {expected:,}"
                + (f" ({short:,} short -- an interrupted copy)" if short > 0 else " (too large)")
            )

    if deep and not report["problems"]:
        for number in wanted:
            rows = index[index["shard"] == number]
            position = int(rows.index[0])
            try:
                trace = np.asarray(np.load(shard_path(root, number), mmap_mode="r")[int(rows.iloc[0]["row"])])
            except Exception as error:
                report["problems"].append(f"shard {number} cannot be read: {error}")
                continue
            if not np.isfinite(trace).all():
                report["problems"].append(f"shard {number} row {position} holds non-finite values")
            elif float(np.abs(trace).max()) == 0.0:
                report["problems"].append(f"shard {number} row {position} is all zeros")
        report["deep"] = True

    report["ok"] = not report["problems"]
    return report


def copy_to(root: str | Path, destination: str | Path, shards: Iterable[int] | None = None) -> Path:
    """Copy a shard set (or named shards) to `destination`, for Colab's local disk.

    Returns the destination directory. Files already present with the right
    size are skipped, so a re-run after a disconnect is cheap.
    """
    import shutil

    root = Path(root)
    destination = Path(destination)
    destination.mkdir(parents=True, exist_ok=True)
    wanted = None if shards is None else {int(s) for s in shards}

    for name in ("meta.json", "index.csv", "progress.json"):
        source = root / name
        if source.exists():
            shutil.copy2(source, destination / name)

    for source in sorted(root.glob("shard_*.npy")):
        number = int(source.stem.split("_")[1])
        if wanted is not None and number not in wanted:
            continue
        target = destination / source.name
        if target.exists() and target.stat().st_size == source.stat().st_size:
            continue
        shutil.copy2(source, target)
    return destination
