"""The common representation for every ECG that enters M12 (S12-05).

One rule decides the whole file: **CODE-15% is never resampled.** It is 46 GB
and 345,779 exams; PTB-XL is 2 GB and 21,799 records. So the common
representation is CODE's own — 400 Hz, 4096 samples, 12 leads in CODE's lead
order — and PTB-XL is resampled up to meet it. The big dataset stays native and
the cheap one does the work.

Everything downstream (shards, dataset, model, checkpoints) assumes an array of
shape ``(4096, 12)``, float32 in the model and float16 on disk.
"""

from __future__ import annotations

#: Sampling rate of the common representation, in Hz. CODE-15%'s native rate.
SAMPLE_RATE: int = 400

#: Samples per record. 4096 at 400 Hz is 10.24 s — CODE's native window.
LENGTH: int = 4096

#: Lead order of the common representation. CODE-15% and PTB-XL ship the leads
#: in this same order, so there is no remapping; this constant exists so that
#: any future dataset is forced to state its order and be checked against it.
LEADS: tuple[str, ...] = (
    "DI", "DII", "DIII", "AVR", "AVL", "AVF",
    "V1", "V2", "V3", "V4", "V5", "V6",
)

#: PTB-XL's own names for the same twelve leads, in the same positions.
PTBXL_LEADS: tuple[str, ...] = (
    "I", "II", "III", "AVR", "AVL", "AVF",
    "V1", "V2", "V3", "V4", "V5", "V6",
)

N_LEADS: int = len(LEADS)

#: The five PTB-XL diagnostic superclasses — the fine-tuning and evaluation
#: target. MI is the headline (C09).
PTBXL_SUPERCLASSES: tuple[str, ...] = ("NORM", "MI", "STTC", "CD", "HYP")

#: CODE-15%'s six labels — the pretraining target only. Note what is absent:
#: there is no myocardial-infarction label in CODE (C09). Pretraining on these
#: six is a representation-learning step, not a diagnosis step.
CODE_LABELS: tuple[str, ...] = ("1dAVb", "RBBB", "LBBB", "SB", "AF", "ST")

#: Band-pass applied identically to both datasets, in Hz. Low cut removes
#: baseline wander, high cut sits under the 400 Hz Nyquist with room to spare.
BANDPASS_HZ: tuple[float, float] = (0.5, 40.0)

#: Butterworth order for that band-pass.
BANDPASS_ORDER: int = 3

#: Units. Both datasets publish millivolts; nothing in this package rescales
#: them, so a record whose peak-to-peak is in the hundreds is a bug upstream.
UNITS: str = "mV"


def n_labels(target: str) -> int:
    """Number of output units for a head trained on `target`."""
    if target == "code6":
        return len(CODE_LABELS)
    if target == "ptbxl5":
        return len(PTBXL_SUPERCLASSES)
    raise ValueError(f"unknown target {target!r}; expected 'code6' or 'ptbxl5'")


def label_names(target: str) -> tuple[str, ...]:
    """Ordered label names for `target`. The order is the column order on disk."""
    if target == "code6":
        return CODE_LABELS
    if target == "ptbxl5":
        return PTBXL_SUPERCLASSES
    raise ValueError(f"unknown target {target!r}; expected 'code6' or 'ptbxl5'")
