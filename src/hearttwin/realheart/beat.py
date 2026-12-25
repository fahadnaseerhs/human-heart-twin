"""How far the ventricles have squeezed at each moment of one beat: 0 is full, 1 is tightest."""

from __future__ import annotations

import numpy as np
from scipy.ndimage import gaussian_filter1d

BEAT_MS = 900.0  # assumed: ACDC does not record how long a frame lasts (M3-Q01)
SAMPLES = 90
SQUEEZE_STARTS_MS = 40.0  # after the muscle's mean electrical arrival
STEP = BEAT_MS / SAMPLES


def _ease(u):
    return 0.5 - 0.5 * np.cos(np.pi * np.clip(u, 0, 1))


def example_beat() -> np.ndarray:
    x = np.arange(SAMPLES) * STEP
    return (
        _ease((x - 40) / 280)
        - 0.78 * _ease((x - 345) / 155)
        - 0.06 * np.clip((x - 500) / 280, 0, 1)
        - 0.16 * _ease((x - 780) / 110)
    )


def kick(ms_after_signal: np.ndarray) -> np.ndarray:
    """Upper-chamber squeeze, 0 to 1."""
    return np.sin(np.pi * np.clip(((ms_after_signal - 20) % BEAT_MS) / 150, 0, 1)) ** 2


def _rising(y: np.ndarray) -> np.ndarray:
    """Closest never-falling curve: the mean of its upper and lower envelopes."""
    return (np.maximum.accumulate(y) + np.minimum.accumulate(y[::-1])[::-1]) / 2


def patient_beat(volume_ml, frame_indices, n_frames: int) -> np.ndarray:
    """One squeeze and one refill from the left ventricle's volume over the scan's frames.

    Sample 0 is the start of the ventricles' clock, so the squeeze begins at 40 ms as it does
    in the example heart. Single-frame jumps are outlining noise and are smoothed away.
    """
    v = np.asarray(volume_ml, float)
    at = np.asarray(frame_indices, float) / n_frames * BEAT_MS
    if len(v) != len(at) or len(v) < 2 or not np.isfinite(v).all():
        raise ValueError("The volume curve needs one finite value per frame, and at least two frames")
    if np.ptp(v) <= 0:
        raise ValueError("The volume curve is flat, so there is no beat to show")
    t = np.arange(SAMPLES) * STEP
    y = np.interp(t, at, v, period=BEAT_MS)
    y = gaussian_filter1d(y, 2.0, mode="wrap")
    y = (y.max() - y) / np.ptp(y)
    y = np.roll(y, -int(np.argmin(y)))
    top = int(np.argmax(y))
    y = np.r_[_rising(y[: top + 1]), _rising(np.r_[y[top + 1 :], y[0]][::-1])[::-1][:-1]]
    y = gaussian_filter1d(y, 1.0, mode="wrap")
    y = (y - y.min()) / np.ptp(y)
    y = np.roll(y, -int(np.argmin(y)))
    return np.roll(y, round(SQUEEZE_STARTS_MS / STEP))
