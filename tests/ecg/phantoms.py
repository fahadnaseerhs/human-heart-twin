"""Synthetic ECGs and synthetic datasets, so the M12 tests need no download.

The same principle as `tests/phantoms.py` for the MRI arm: the tests must pass
on a clean checkout with no data present, which means every fixture here is
generated. The phantom beat is crude — a Gaussian QRS on a baseline — but it is
periodic, has a known rate, and has a known amplitude, which is all any of the
shape, padding and normalisation assertions need.
"""

from __future__ import annotations

import numpy as np

from hearttwin.ecg.spec import LENGTH, N_LEADS, SAMPLE_RATE


def beat_train(
    n_samples: int = LENGTH,
    rate: int = SAMPLE_RATE,
    bpm: float = 60.0,
    amplitude: float = 1.0,
    leads: int = N_LEADS,
    seed: int = 0,
) -> np.ndarray:
    """A periodic QRS-like train, ``(n_samples, leads)``, in notional millivolts."""
    rng = np.random.default_rng(seed)
    time = np.arange(n_samples) / rate
    period = 60.0 / bpm
    phase = np.mod(time, period)
    qrs = np.exp(-0.5 * ((phase - 0.05) / 0.012) ** 2)
    twave = 0.25 * np.exp(-0.5 * ((phase - 0.30) / 0.05) ** 2)
    base = (qrs + twave).astype(np.float32)
    gains = np.linspace(0.5, 1.5, leads, dtype=np.float32)
    signal = amplitude * base[:, None] * gains[None, :]
    signal += rng.normal(0.0, 0.01, size=signal.shape).astype(np.float32)
    return signal.astype(np.float32)


def padded_beat_train(valid_samples: int = 2800, **kwargs) -> tuple[np.ndarray, tuple[int, int]]:
    """A 7-second-style record: real signal centred in a 4096 window, zeros either side.

    This reproduces CODE-15%'s documented padding (S12-03) so the detector can
    be tested against a case whose answer is known.
    """
    trace = np.zeros((LENGTH, N_LEADS), dtype=np.float32)
    start = (LENGTH - valid_samples) // 2
    trace[start:start + valid_samples] = beat_train(valid_samples, **kwargs)
    return trace, (start, start + valid_samples)


def shard_set(root, n: int = 40, target: str = "ptbxl5", source: str = "ptbxl", seed: int = 0):
    """Write a small, valid shard set and return its directory.

    Patients get two records each, so the leakage assertion has something real
    to check and the patient-level bootstrap has repeated patients to resample.
    """
    from hearttwin.ecg.shards import ShardWriter
    from hearttwin.ecg.spec import label_names

    rng = np.random.default_rng(seed)
    labels = label_names(target)
    with ShardWriter(root, source=source, target=target, shard_rows=16, commit="test") as writer:
        for record in range(n):
            patient = record // 2
            positive = record % 3 == 0
            trace = beat_train(bpm=90.0 if positive else 60.0, amplitude=1.5 if positive else 1.0, seed=record)
            from hearttwin.ecg.preprocess import to_common

            common, bounds = to_common(trace, 400, already_400hz=True)
            vector = np.zeros(len(labels), dtype=np.float32)
            vector[0] = 1.0 if positive else 0.0
            if len(labels) > 1:
                vector[1] = 1.0 if (record % 4 == 0) else 0.0
            writer.add(
                common,
                record_id=1000 + record,
                patient_id=patient,
                labels=vector.tolist(),
                bounds=bounds,
                fold=1 + (patient % 10),
            )
        writer.mark_done("phantom")
    _ = rng
    return root
