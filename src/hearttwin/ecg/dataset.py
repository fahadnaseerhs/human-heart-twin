"""The torch dataset over a shard set, and the augmentation that is allowed.

Augmentation is deliberately thin. An ECG is not a photograph: a horizontal
flip reverses time, a vertical flip inverts the polarity of a lead and turns a
normal beat into a pathological one, and a rotation has no meaning at all. What
is left is honest:

* **random crop inside the valid region** — a window of the real signal, so the
  model sees different beats of the same record across epochs;
* **amplitude scale** — a gain change, which a different machine would produce;
* **baseline wander** — a slow sinusoid, which a breathing patient produces;
* **lead dropout** — one lead zeroed, which a detached electrode produces.

Validation and test read the record as stored, centre-cropped, with nothing
applied.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any, Sequence

import numpy as np
from torch.utils.data import Dataset

from hearttwin.ecg.shards import ShardReader
from hearttwin.ecg.spec import LENGTH, N_LEADS


class EcgShardDataset(Dataset):
    """Records from a shard set, filtered to `positions`.

    Returns ``{'signal': (12, 4096) float32, 'label': (n_labels,) float32,
    'record_id': int}`` — channels first, as 1D convolutions want.
    """

    def __init__(
        self,
        root: str | Path | None = None,
        positions: Sequence[int] | None = None,
        window: int = LENGTH,
        train: bool = False,
        seed: int = 0,
        scale_range: tuple[float, float] = (0.8, 1.25),
        wander_mv: float = 0.1,
        lead_dropout: float = 0.1,
        reader: ShardReader | None = None,
    ) -> None:
        if reader is None and root is None:
            raise ValueError("give either root (a shard directory) or reader")
        self.reader = reader or ShardReader(root)  # type: ignore[arg-type]
        self.positions = list(range(len(self.reader))) if positions is None else [int(p) for p in positions]
        if window > LENGTH:
            raise ValueError(f"window {window} exceeds the stored length {LENGTH}")
        self.window = int(window)
        self.train = bool(train)
        self.scale_range = scale_range
        self.wander_mv = float(wander_mv)
        self.lead_dropout = float(lead_dropout)
        self.labels = list(self.reader.meta.labels)
        self._seed = int(seed)

    def __len__(self) -> int:
        return len(self.positions)

    # ---------------------------------------------------------------- crop --

    def _crop(self, trace: np.ndarray, bounds: tuple[int, int], rng: np.random.Generator) -> np.ndarray:
        start, stop = bounds
        valid = max(0, stop - start)
        if valid <= self.window:
            # The real signal is shorter than the window: centre it and keep the
            # padding, which is what the model will see at inference too.
            centre = (start + stop) // 2
            left = max(0, min(LENGTH - self.window, centre - self.window // 2))
            return trace[left:left + self.window]
        if self.train:
            left = int(rng.integers(start, stop - self.window + 1))
        else:
            left = start + (valid - self.window) // 2
        return trace[left:left + self.window]

    # -------------------------------------------------------- augmentation --

    def _augment(self, window: np.ndarray, rng: np.random.Generator) -> np.ndarray:
        low, high = self.scale_range
        window = window * np.float32(rng.uniform(low, high))

        if self.wander_mv > 0:
            n = window.shape[0]
            frequency = rng.uniform(0.05, 0.5)  # Hz; respiration and electrode drift
            phase = rng.uniform(0.0, 2.0 * np.pi)
            time = np.arange(n, dtype=np.float32) / 400.0
            drift = np.float32(rng.uniform(0.0, self.wander_mv)) * np.sin(
                2.0 * np.pi * frequency * time + phase
            ).astype(np.float32)
            window = window + drift[:, None]

        if self.lead_dropout > 0 and rng.random() < self.lead_dropout:
            window = window.copy()
            window[:, int(rng.integers(0, N_LEADS))] = 0.0
        return window

    # ---------------------------------------------------------------- item --

    def __getitem__(self, position: int) -> dict[str, Any]:
        index = self.positions[position]
        rng = np.random.default_rng((self._seed, index))
        trace = self.reader.trace(index)
        window = self._crop(trace, self.reader.bounds(index), rng)
        if self.train:
            window = self._augment(window, rng)
        signal = np.ascontiguousarray(window.T, dtype=np.float32)  # (12, window)
        return {
            "signal": signal,
            "label": self.reader.labels(index),
            "record_id": self.reader.record_id(index),
            "patient_id": self.reader.patient_id(index),
        }


def positions_for_role(reader: ShardReader, role: str, assignment: dict[int, str] | None = None) -> list[int]:
    """Row positions whose patient (or record) is in `role`.

    `assignment` maps patient id -> role for CODE, or record id -> role for
    PTB-XL, whose folds are per record. Which key is in play is decided by the
    shard set's own source, so a caller cannot mix them up.
    """
    index = reader.index
    if assignment is None:
        if "role" not in index.columns:
            raise SystemExit("no role column in the index and no assignment given")
        mask = index["role"].astype(str) == role
    elif reader.meta.source == "ptbxl":
        mask = index["record_id"].map(lambda r: assignment.get(int(r)) == role)
    else:
        mask = index["patient_id"].map(lambda p: assignment.get(int(p)) == role)
    return [int(p) for p in np.flatnonzero(np.asarray(mask, dtype=bool))]


def pos_weight(reader: ShardReader, positions: Sequence[int] | None = None) -> np.ndarray:
    """``(1 - p) / p`` per label, for BCE on imbalanced multi-label targets.

    Clamped to 20 so a label with a 0.3% positive rate cannot dominate the
    gradient; a label with no positives at all gets weight 1 and a warning is
    the caller's business.
    """
    index = reader.index if positions is None else reader.index.iloc[list(positions)]
    weights = []
    for name in reader.meta.labels:
        rate = float(np.asarray(index[name], dtype=np.float32).mean())
        weights.append(1.0 if rate <= 0.0 else min(20.0, (1.0 - rate) / max(rate, 1e-6)))
    return np.asarray(weights, dtype=np.float32)
