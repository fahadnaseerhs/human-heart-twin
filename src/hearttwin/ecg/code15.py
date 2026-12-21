"""CODE-15% reader (S12-02, S12-03, S12-04).

Two documented traps are handled here, and both are *detected* rather than
assumed, because the published material contradicts itself:

**S12-04 — the key names.** The Zenodo usage snippet reads ``f['signal']`` and
``f['id_exam']``; the dataset description says ``tracings`` and ``exam_id``.
Rather than pick one, :func:`probe_part` opens the file, reports what is
actually there, and :func:`open_part` resolves the names on every open. The
probe's answer belongs in the vault (S12-04 asks for it written down).

**S12-03 — the zero padding.** Seven-second recordings are centred in the 4096
sample window with roughly 648 zeros at each end; ten-second ones fill it. A
model trained without handling this learns "padded means 7 seconds", which
correlates with the recording site. :func:`valid_bounds` finds the real signal
for every exam and the bounds travel with the record into the shard index, so
the dataset can crop inside them.

Nothing in this module loads a whole part into memory: a part is 2.7 GB.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterator

import numpy as np

from hearttwin.ecg.spec import LENGTH, N_LEADS

#: Candidate dataset names for the waveform array, best guess first.
TRACING_KEYS: tuple[str, ...] = ("tracings", "signal", "signals", "x")

#: Candidate dataset names for the exam id vector.
EXAM_ID_KEYS: tuple[str, ...] = ("exam_id", "id_exam", "exam_ids", "ids")

#: The first eight bytes of any HDF5 file. Checked before h5py is asked to open one, because
#: h5py's own message for a non-HDF5 file -- "Unable to synchronously open file (file signature
#: not found)" -- says nothing about the actual cause, which is almost always that the download
#: produced something else. CODE-15%'s parts ship as **.zip** archives holding one .hdf5 each;
#: asking Zenodo for the .hdf5 name directly returns a body that is not HDF5, and without this
#: check you learn that from h5py after a 2.7 GB download (2026-12-07).
HDF5_MAGIC: bytes = bytes.fromhex("894844460d0a1a0a")

#: The first four bytes of a ZIP archive -- what a CODE part is before it is unzipped.
ZIP_MAGIC: bytes = bytes.fromhex("504b0304")

#: Anything below this absolute value in mV counts as padding, not signal. A
#: true zero sample inside a recording is possible but isolated; the bound
#: search below requires a run, so one zero does not shorten the record.
ZERO_TOL: float = 1e-7


@dataclass(frozen=True)
class PartKeys:
    """Which HDF5 keys this part actually uses, as opened."""

    tracings: str
    exam_id: str | None
    n_exams: int
    shape: tuple[int, ...]
    dtype: str

    def as_dict(self) -> dict[str, Any]:
        return {
            "tracings_key": self.tracings,
            "exam_id_key": self.exam_id,
            "n_exams": self.n_exams,
            "shape": list(self.shape),
            "dtype": self.dtype,
        }


def _resolve(keys: list[str], candidates: tuple[str, ...], what: str) -> str:
    for name in candidates:
        if name in keys:
            return name
    raise KeyError(
        f"No {what} dataset in the HDF5 file. Tried {candidates}; the file holds {keys}. "
        "Add the real name to the candidate tuple in hearttwin.ecg.code15 and record it in the vault (S12-04)."
    )


def assert_hdf5(path: str | Path) -> None:
    """Fail with a useful message if `path` is not an HDF5 file.

    h5py's own words for this are "Unable to synchronously open file (file signature not found)",
    which names the symptom and not one of the causes. Each cause below has a different fix, so
    each gets its own sentence: a ZIP is a CODE part still in its archive (they ship as
    `exams_partN.zip`, one `.hdf5` inside), and HTML or JSON is a download that returned a page.
    Checked before the open, so a 2.7 GB mistake is reported in milliseconds.
    """
    path = Path(path)
    if not path.exists():
        raise SystemExit(f"{path} does not exist.")
    with path.open("rb") as handle:
        head = handle.read(8)
    if head == HDF5_MAGIC:
        return
    size = path.stat().st_size
    if head[:4] == ZIP_MAGIC:
        raise SystemExit(
            f"{path.name} is a ZIP archive, not HDF5 ({size / 1e9:.2f} GB). CODE-15% ships each part as a "
            ".zip holding one .hdf5 -- unzip it and point at the member."
        )
    if head[:1] in (b"<", b"{"):
        raise SystemExit(
            f"{path.name} is a web page or JSON, not HDF5 ({size:,} bytes, starts {head!r}). The download "
            "returned an error body; check the file name against the Zenodo record."
        )
    raise SystemExit(
        f"{path.name} is not an HDF5 file ({size:,} bytes, starts {head!r}). Re-download it -- a truncated "
        "file looks like this too."
    )


def probe_part(path: str | Path) -> PartKeys:
    """Open one part read-only and report its real key names and shape (S12-04).

    This is the first thing to run against a freshly downloaded part, before
    any shard is written. It reads a handful of bytes, not the 2.7 GB.
    """
    import h5py

    path = Path(path)
    assert_hdf5(path)
    with h5py.File(path, "r") as handle:
        keys = list(handle.keys())
        tracings = _resolve(keys, TRACING_KEYS, "waveform")
        try:
            exam_id = _resolve(keys, EXAM_ID_KEYS, "exam id")
        except KeyError:
            exam_id = None
        dset = handle[tracings]
        shape = tuple(int(x) for x in dset.shape)
        dtype = str(dset.dtype)
        if len(shape) != 3:
            raise ValueError(f"{path.name}: expected a 3-D waveform array, got shape {shape}")
        if shape[1] != LENGTH or shape[2] != N_LEADS:
            raise ValueError(
                f"{path.name}: expected (N, {LENGTH}, {N_LEADS}) but the file says {shape}. "
                "If the axes are transposed, fix it here, not downstream."
            )
        return PartKeys(tracings, exam_id, shape[0], shape, dtype)


def valid_bounds(trace: np.ndarray, tol: float = ZERO_TOL, min_run: int = 8) -> tuple[int, int]:
    """Return ``(start, stop)`` of the non-padded region of one ``(LENGTH, 12)`` trace.

    A sample counts as signal when **any** lead is non-zero there, and the
    bound is taken from the first and last such sample. ``min_run`` guards
    against a single spurious non-zero sample inside the padding extending the
    bound: the first ``min_run`` consecutive live samples open the record.

    Returns ``(0, LENGTH)`` for a fully populated trace, and for an all-zero
    trace — a dead record, which the caller should drop, not crop.
    """
    live = np.abs(trace).max(axis=1) > tol
    if not live.any():
        return 0, int(trace.shape[0])
    if min_run > 1:
        kernel = np.ones(min_run, dtype=np.int32)
        runs = np.convolve(live.astype(np.int32), kernel, mode="valid") == min_run
        if runs.any():
            first = int(np.argmax(runs))
            last = int(len(runs) - 1 - np.argmax(runs[::-1])) + min_run
            return first, last
    index = np.flatnonzero(live)
    return int(index[0]), int(index[-1]) + 1


def is_padded(start: int, stop: int, length: int = LENGTH) -> bool:
    """True when the trace carries padding at either end."""
    return start > 0 or stop < length


def iter_part(
    path: str | Path,
    batch: int = 256,
    keys: PartKeys | None = None,
) -> Iterator[tuple[np.ndarray, np.ndarray, int]]:
    """Yield ``(traces, exam_ids, offset)`` in row batches, streaming from disk.

    ``traces`` is ``(b, LENGTH, 12)`` float32; ``exam_ids`` is ``(b,)`` int64,
    or ``-1`` where the part carries no id vector. ``offset`` is the row index
    of the first record of the batch within the part, so a caller that crashes
    can restart at a row rather than at the file.
    """
    import h5py

    path = Path(path)
    keys = keys or probe_part(path)
    with h5py.File(path, "r") as handle:
        traces = handle[keys.tracings]
        ids = handle[keys.exam_id] if keys.exam_id else None
        total = traces.shape[0]
        for start in range(0, total, batch):
            stop = min(total, start + batch)
            chunk = np.asarray(traces[start:stop], dtype=np.float32)
            if ids is not None:
                exam_ids = np.asarray(ids[start:stop]).astype(np.int64).reshape(-1)
            else:
                exam_ids = np.full(stop - start, -1, dtype=np.int64)
            yield chunk, exam_ids, start


def load_exams_csv(path: str | Path) -> "Any":
    """Read CODE-15%'s ``exams.csv``, keeping only what M12 uses.

    Columns kept: ``exam_id``, ``patient_id`` (the split key — never split by
    exam), the six labels, ``trace_file``, and ``age``/``is_male`` when present.
    ``death``/``timey`` are deliberately *not* used this cycle; the module note
    records survival prediction as further work.
    """
    import pandas as pd

    from hearttwin.ecg.spec import CODE_LABELS

    frame = pd.read_csv(path)
    frame.columns = [c.strip() for c in frame.columns]
    required = {"exam_id", "patient_id"}
    missing = required - set(frame.columns)
    if missing:
        raise ValueError(f"{path}: exams.csv is missing {sorted(missing)}; it holds {list(frame.columns)}")
    label_cols = [c for c in CODE_LABELS if c in frame.columns]
    if len(label_cols) != len(CODE_LABELS):
        absent = sorted(set(CODE_LABELS) - set(label_cols))
        raise ValueError(f"{path}: exams.csv is missing label column(s) {absent}")
    extra = [c for c in ("trace_file", "age", "is_male", "nn_predicted_age") if c in frame.columns]
    keep = ["exam_id", "patient_id", *label_cols, *extra]
    out = frame[keep].copy()
    out["exam_id"] = out["exam_id"].astype(np.int64)
    out["patient_id"] = out["patient_id"].astype(np.int64)
    for col in label_cols:
        out[col] = out[col].astype(np.float32)
    return out
