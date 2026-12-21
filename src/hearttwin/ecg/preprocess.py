"""The identical preprocessing both datasets pass through (S12-05).

The word that matters is **identical**. The experiment in C09 is a difference
between two initialisations; if CODE and PTB-XL were filtered or normalised
differently, the difference would also contain a preprocessing effect and the
result would mean nothing. So there is one function, :func:`to_common`, and both
datasets call it.

Order: resample to 400 Hz -> band-pass 0.5-40 Hz -> pad or crop to 4096 ->
per-record, per-lead z-score. The z-score is last so that the filter does not
see an already-normalised signal, and per-lead so that a dead lead cannot
rescale the other eleven.
"""

from __future__ import annotations

import numpy as np

from hearttwin.ecg.spec import BANDPASS_HZ, BANDPASS_ORDER, LENGTH, N_LEADS, SAMPLE_RATE


def resample_to(signal: np.ndarray, rate_in: int, rate_out: int = SAMPLE_RATE) -> np.ndarray:
    """Polyphase resample ``(samples, leads)`` from `rate_in` to `rate_out`.

    Polyphase rather than Fourier: ``resample_poly`` is anti-aliased and does
    not assume the record is periodic, which an ECG is not.
    """
    if rate_in == rate_out:
        return np.asarray(signal, dtype=np.float32)
    from math import gcd

    from scipy.signal import resample_poly

    divisor = gcd(int(rate_in), int(rate_out))
    up = int(rate_out) // divisor
    down = int(rate_in) // divisor
    out = resample_poly(np.asarray(signal, dtype=np.float64), up, down, axis=0)
    return np.asarray(out, dtype=np.float32)


def bandpass(signal: np.ndarray, rate: int = SAMPLE_RATE, band: tuple[float, float] = BANDPASS_HZ) -> np.ndarray:
    """Zero-phase Butterworth band-pass along the sample axis.

    ``sosfiltfilt`` is used so the filter adds no phase shift: a shifted QRS
    would move every interval the model might otherwise learn.
    """
    from scipy.signal import butter, sosfiltfilt

    low, high = band
    nyquist = rate / 2.0
    high = min(high, nyquist * 0.98)
    sos = butter(BANDPASS_ORDER, [low / nyquist, high / nyquist], btype="bandpass", output="sos")
    filtered = sosfiltfilt(sos, np.asarray(signal, dtype=np.float64), axis=0)
    return np.asarray(filtered, dtype=np.float32)


def fit_length(signal: np.ndarray, length: int = LENGTH, centre: bool = True) -> np.ndarray:
    """Centre-pad with zeros or centre-crop to exactly `length` samples.

    Padding reproduces CODE's own convention — zeros at both ends, the signal
    centred — so a padded PTB-XL record and a padded CODE record look the same
    to the model. The shard index records where the real signal starts and
    stops, so the dataset never has to guess.
    """
    signal = np.asarray(signal, dtype=np.float32)
    n = signal.shape[0]
    if n == length:
        return signal
    if n > length:
        start = (n - length) // 2 if centre else 0
        return signal[start:start + length]
    pad = length - n
    before = pad // 2 if centre else 0
    after = pad - before
    return np.pad(signal, ((before, after), (0, 0)), mode="constant")


def zscore(signal: np.ndarray, eps: float = 1e-6, bounds: tuple[int, int] | None = None) -> np.ndarray:
    """Per-lead z-score. Statistics come from `bounds` only, when given.

    This is the padding trap's second half (S12-03). A 7-second record padded to
    10.24 s is 37% zeros; a z-score over the whole window would scale it
    differently from an unpadded record of the same heart, and the model would
    read the scale as a feature. Taking mean and standard deviation inside the
    valid region removes that.
    """
    signal = np.asarray(signal, dtype=np.float32)
    if bounds is None:
        window = signal
    else:
        start, stop = bounds
        window = signal[start:stop] if stop > start else signal
    mean = window.mean(axis=0, keepdims=True)
    std = window.std(axis=0, keepdims=True)
    out = (signal - mean) / np.maximum(std, eps)
    if bounds is not None:
        start, stop = bounds
        if start > 0:
            out[:start] = 0.0
        if stop < out.shape[0]:
            out[stop:] = 0.0
    return np.asarray(out, dtype=np.float32)


def to_common(
    signal: np.ndarray,
    rate_in: int,
    bounds: tuple[int, int] | None = None,
    already_400hz: bool = False,
) -> tuple[np.ndarray, tuple[int, int]]:
    """Put one record into the common representation.

    Returns ``(array of shape (4096, 12) float32, valid bounds in the output)``.

    `bounds` are the valid sample bounds **in the input**, as CODE's padding
    detection reports them; they are carried through the resample and the length
    fit so that the returned bounds still point at real signal.
    """
    signal = np.asarray(signal, dtype=np.float32)
    if signal.ndim != 2 or signal.shape[1] != N_LEADS:
        raise ValueError(f"expected (samples, {N_LEADS}), got {signal.shape}")

    n_in = signal.shape[0]
    start_in, stop_in = bounds if bounds is not None else (0, n_in)

    if not already_400hz and rate_in != SAMPLE_RATE:
        scale = SAMPLE_RATE / rate_in
        signal = resample_to(signal, rate_in, SAMPLE_RATE)
        start_in = int(round(start_in * scale))
        stop_in = min(signal.shape[0], int(round(stop_in * scale)))

    signal = bandpass(signal, SAMPLE_RATE)

    n = signal.shape[0]
    if n > LENGTH:
        offset = (n - LENGTH) // 2
        start_out = max(0, start_in - offset)
        stop_out = min(LENGTH, max(start_out, stop_in - offset))
    elif n < LENGTH:
        offset = (LENGTH - n) // 2
        start_out = start_in + offset
        stop_out = min(LENGTH, stop_in + offset)
    else:
        start_out, stop_out = start_in, min(LENGTH, stop_in)
    signal = fit_length(signal, LENGTH)

    if stop_out <= start_out:
        start_out, stop_out = 0, LENGTH
    signal = zscore(signal, bounds=(start_out, stop_out))
    return signal, (int(start_out), int(stop_out))
