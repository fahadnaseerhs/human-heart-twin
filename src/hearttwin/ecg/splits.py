"""Patient-level splits and the leakage assertion (S12-06, AC-3).

The MRI arm has ``splits/acdc_v1.json`` and a leakage check that fails the
build if a patient crosses a fold (ADR 0002). This is the same thing for the
ECG arm, and it matters more here: CODE-15% holds 345,779 exams from 233,770
patients, so **most patients have more than one exam**. Splitting by exam would
put the same heart on both sides of the line and inflate every number.

PTB-XL needs no split built: it ships ``strat_fold``, and M12 uses folds 1-8 /
9 / 10. This module writes that assignment down anyway, so one file answers
"which record was in which role" for both datasets.
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any, Sequence

import numpy as np

REPO = Path(__file__).resolve().parents[3]
DEFAULT_SPLIT = REPO / "splits" / "ecg_v1.json"


def _bucket(patient_id: int, salt: str, n: int) -> int:
    """Stable hash of a patient id into one of `n` buckets.

    A hash rather than a shuffle: it is reproducible without storing a seed
    state, and adding CODE parts later does not move a patient already placed.
    """
    digest = hashlib.sha256(f"{salt}:{patient_id}".encode()).digest()
    return int.from_bytes(digest[:8], "big") % n


def code_split(patient_ids: Sequence[int], val_fraction: float = 0.02, salt: str = "code15-v1") -> dict[int, str]:
    """Assign CODE-15% patients to 'train' or 'val'. No test role: CODE is pretraining only.

    2% of 233,770 patients is ~4,700 — enough to watch pretraining without
    spending GPU time on a validation pass over tens of thousands of exams.
    """
    if not 0.0 < val_fraction < 0.5:
        raise ValueError(f"val_fraction {val_fraction} is not in (0, 0.5)")
    buckets = max(2, int(round(1.0 / val_fraction)))
    return {int(pid): ("val" if _bucket(int(pid), salt, buckets) == 0 else "train") for pid in set(patient_ids)}


def assert_no_patient_overlap(assignment: dict[int, str]) -> None:
    """A patient maps to exactly one role. Trivially true for a dict; the real
    check is :func:`assert_index_clean`, which looks at the rows on disk."""
    roles = {}
    for pid, role in assignment.items():
        if pid in roles and roles[pid] != role:
            raise AssertionError(f"patient {pid} is in both {roles[pid]} and {role}")
        roles[pid] = role


def assert_index_clean(index: "Any", role_column: str = "role") -> dict[str, Any]:
    """Fail loudly if any patient id appears under more than one role (AC-3).

    This runs against the shard index actually used for training, not against
    the plan — which is the only version of the check worth having.
    """
    grouped = index.groupby("patient_id")[role_column].nunique()
    offenders = grouped[grouped > 1]
    if len(offenders):
        sample = list(offenders.index[:10])
        raise AssertionError(
            f"{len(offenders)} patient(s) appear in more than one role, e.g. {sample}. "
            "Training on this would leak. Rebuild the split."
        )
    summary = {
        "n_records": int(len(index)),
        "n_patients": int(index["patient_id"].nunique()),
        "roles": {str(k): int(v) for k, v in index[role_column].value_counts().items()},
        "patients_per_role": {
            str(role): int(part["patient_id"].nunique()) for role, part in index.groupby(role_column)
        },
        "leakage": "none",
    }
    return summary


def attach_role(index: "Any", assignment: dict[int, str], default: str = "train") -> "Any":
    """Add a ``role`` column to a shard index from a patient -> role mapping."""
    index = index.copy()
    index["role"] = [assignment.get(int(pid), default) for pid in index["patient_id"]]
    return index


def ptbxl_roles(records: Sequence[Any]) -> dict[int, str]:
    """record_id -> role from PTB-XL's official folds. Keyed by ecg_id, not patient.

    PTB-XL's stratification is already patient-disjoint; this returns the
    per-record roles so the same assertion can be run against it, and the claim
    "patient-disjoint" is checked rather than inherited.
    """
    from hearttwin.ecg.ptbxl import role_of

    return {int(r.ecg_id): role_of(int(r.fold)) for r in records}


def write_split(
    path: str | Path = DEFAULT_SPLIT,
    code: dict[int, str] | None = None,
    ptbxl: dict[int, str] | None = None,
    notes: dict[str, Any] | None = None,
) -> Path:
    """Freeze the split to JSON. Written once; read by every run afterwards."""
    from hearttwin.utils import git_state

    commit, dirty = git_state()
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "version": 1,
        "commit": commit,
        "dirty": dirty,
        "code15": {
            "split_by": "patient_id",
            "roles": {str(k): v for k, v in sorted((code or {}).items())},
            "n_patients": len(code or {}),
        },
        "ptbxl": {
            "split_by": "official strat_fold (1-8 train, 9 val, 10 test)",
            "roles": {str(k): v for k, v in sorted((ptbxl or {}).items())},
            "n_records": len(ptbxl or {}),
        },
        "notes": notes or {},
    }
    path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    return path


def read_split(path: str | Path = DEFAULT_SPLIT) -> dict[str, Any]:
    path = Path(path)
    if not path.exists():
        raise SystemExit(f"{path} not found. Build it with `hearttwin ecg split`.")
    payload = json.loads(path.read_text(encoding="utf-8"))
    for key in ("code15", "ptbxl"):
        payload[key]["roles"] = {int(k): v for k, v in payload[key]["roles"].items()}
    return payload


def class_balance(index: "Any", labels: Sequence[str]) -> dict[str, float]:
    """Positive rate per label, for the data card and for pos_weight."""
    return {name: float(np.asarray(index[name], dtype=np.float32).mean()) for name in labels}
