"""PTB-XL reader (S12-01, S12-03, S12-06).

PTB-XL is the dataset the claim is made on, so three things are taken from the
dataset's own files rather than reconstructed:

* the **superclass labels**, mapped through ``scp_statements.csv``'s
  ``diagnostic_class`` column — not a hand-written code list;
* the **official 10 folds** in ``strat_fold``, used as folds 1-8 train,
  9 validation, 10 test (M12's split rule);
* the **patient id**, so the leakage assertion has something to assert on.

A record with no diagnostic statement at all gets an all-zero label vector and
is dropped: an unlabelled record is not a negative.
"""

from __future__ import annotations

import ast
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

from hearttwin.ecg.spec import PTBXL_SUPERCLASSES

#: Folds of the official 10-fold stratification, by role. Fold 10 is the test
#: fold and is opened exactly once (AC-4).
TRAIN_FOLDS: tuple[int, ...] = (1, 2, 3, 4, 5, 6, 7, 8)
VAL_FOLDS: tuple[int, ...] = (9,)
TEST_FOLDS: tuple[int, ...] = (10,)

#: PTB-XL's two published rates. 500 Hz is the one M12 reads, because the
#: common representation is 400 Hz and downsampling 500 -> 400 keeps more than
#: upsampling 100 -> 400 invents.
NATIVE_RATE: int = 500


@dataclass(frozen=True)
class PtbxlRecord:
    """One PTB-XL record's metadata, before the waveform is read."""

    ecg_id: int
    patient_id: int
    fold: int
    labels: np.ndarray  # (5,) float32, multi-label over PTBXL_SUPERCLASSES
    filename: str

    @property
    def is_normal(self) -> bool:
        return bool(self.labels[PTBXL_SUPERCLASSES.index("NORM")] > 0)


def superclass_map(root: str | Path) -> dict[str, str]:
    """SCP code -> diagnostic superclass, read from ``scp_statements.csv``.

    Only rows with ``diagnostic == 1`` carry a superclass; the rest are form and
    rhythm statements, which the five superclasses do not cover.
    """
    import pandas as pd

    path = Path(root) / "scp_statements.csv"
    if not path.exists():
        raise SystemExit(f"{path} not found. Point --ptbxl-root at the folder that holds ptbxl_database.csv.")
    frame = pd.read_csv(path, index_col=0)
    frame = frame[frame.get("diagnostic", 0) == 1]
    mapping = {str(code): str(cls) for code, cls in frame["diagnostic_class"].items() if isinstance(cls, str)}
    unknown = sorted({v for v in mapping.values()} - set(PTBXL_SUPERCLASSES))
    if unknown:
        raise ValueError(f"scp_statements.csv names superclass(es) {unknown} that M12 does not model")
    return mapping


def load_records(root: str | Path, drop_unlabelled: bool = True) -> list[PtbxlRecord]:
    """Read ``ptbxl_database.csv`` into records with 5-way multi-label vectors.

    A statement counts towards a superclass when its likelihood is missing or
    above zero; PTB-XL writes ``{'IMI': 100.0}`` style dictionaries, and a
    likelihood of 0 means the statement was considered and rejected.
    """
    import pandas as pd

    root = Path(root)
    path = root / "ptbxl_database.csv"
    if not path.exists():
        raise SystemExit(f"{path} not found. Download PTB-XL v1.0.3 from PhysioNet first (S12-01).")
    mapping = superclass_map(root)
    frame = pd.read_csv(path, index_col="ecg_id")

    filename_col = "filename_hr" if "filename_hr" in frame.columns else "filename_lr"
    records: list[PtbxlRecord] = []
    for ecg_id, row in frame.iterrows():
        codes = row.get("scp_codes")
        statements = ast.literal_eval(codes) if isinstance(codes, str) else dict(codes or {})
        vector = np.zeros(len(PTBXL_SUPERCLASSES), dtype=np.float32)
        for code, likelihood in statements.items():
            superclass = mapping.get(str(code))
            if superclass is None:
                continue
            if likelihood is not None and float(likelihood) == 0.0:
                continue
            vector[PTBXL_SUPERCLASSES.index(superclass)] = 1.0
        if drop_unlabelled and not vector.any():
            continue
        records.append(
            PtbxlRecord(
                ecg_id=int(ecg_id),
                patient_id=int(row["patient_id"]),
                fold=int(row["strat_fold"]),
                labels=vector,
                filename=str(row[filename_col]),
            )
        )
    if not records:
        raise ValueError(f"{path} produced no labelled records; check scp_statements.csv")
    return records


def role_of(fold: int) -> str:
    """'train', 'val' or 'test' for an official fold number."""
    if fold in TRAIN_FOLDS:
        return "train"
    if fold in VAL_FOLDS:
        return "val"
    if fold in TEST_FOLDS:
        return "test"
    raise ValueError(f"fold {fold} is not one of PTB-XL's 1-10")


def read_waveform(record: PtbxlRecord, root: str | Path) -> tuple[np.ndarray, int]:
    """Read one record's twelve leads. Returns ``(samples, leads)`` float32 and its rate.

    The lead order is checked against the spec rather than trusted: a silent
    reordering between datasets would be invisible in every metric and fatal to
    the result.
    """
    import wfdb

    from hearttwin.ecg.spec import PTBXL_LEADS

    path = Path(root) / record.filename
    signal, fields = wfdb.rdsamp(str(path.with_suffix("")))
    names = [str(n).upper() for n in fields["sig_name"]]
    expected = [n.upper() for n in PTBXL_LEADS]
    if names != expected:
        order = [names.index(n) for n in expected if n in names]
        if len(order) != len(expected):
            raise ValueError(f"{path.name}: leads {names} do not cover {expected}")
        signal = signal[:, order]
    return np.asarray(signal, dtype=np.float32), int(fields["fs"])


def summarise(records: list[PtbxlRecord]) -> dict[str, Any]:
    """Counts per superclass and per role, for the data card and S12-06."""
    out: dict[str, Any] = {"n_records": len(records), "n_patients": len({r.patient_id for r in records})}
    for index, name in enumerate(PTBXL_SUPERCLASSES):
        out[f"n_{name}"] = int(sum(1 for r in records if r.labels[index] > 0))
    for role in ("train", "val", "test"):
        subset = [r for r in records if role_of(r.fold) == role]
        out[f"{role}_records"] = len(subset)
        out[f"{role}_patients"] = len({r.patient_id for r in subset})
    return out
