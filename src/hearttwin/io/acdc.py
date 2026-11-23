"""ACDC patient loading: Info.cfg parsing and the Patient object (see M0 Data Contract)."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

from hearttwin.io.nifti import read_volume
from hearttwin.splits.leakage import assert_not_leaked, load_spec

TEST_IDS = range(101, 151)
TRAIN_IDS = range(1, 101)
KNOWN_INFO_KEYS = {"ED", "ES", "Group", "Height", "Weight", "NbFrame"}


def split_of(pid: str) -> str:
    """Split from the id range, never from the folder alone."""
    n = int(re.fullmatch(r"patient(\d{3})", pid).group(1))
    if n in TRAIN_IDS:
        return "train"
    if n in TEST_IDS:
        return "test"
    raise ValueError(f"{pid} is outside 001-150")


def parse_info_cfg(path: str | Path) -> dict[str, str]:
    """Parse `Key: value` lines. Every key is kept, nothing is dropped."""
    out: dict[str, str] = {}
    for line in Path(path).read_text(encoding="utf-8", errors="replace").splitlines():
        if ":" in line:
            key, value = line.split(":", 1)
            out[key.strip()] = value.strip()
    return out


@dataclass
class Patient:
    pid: str
    split: str
    group: str | None
    height_cm: float
    weight_kg: float
    ed: int  # 0-based
    es: int  # 0-based
    n_frames: int
    cine: np.ndarray | None
    img_ed: np.ndarray
    img_es: np.ndarray
    mask_ed: np.ndarray | None
    mask_es: np.ndarray | None
    spacing: tuple[float, float, float]
    affine: np.ndarray
    extra: dict = field(default_factory=dict)


def load_patient(pid: str, root: str | Path, with_cine: bool = False, check_splits: bool = True) -> Patient:
    """Load one patient from an ACDC folder laid out as root/{training,testing}/<pid>/.

    If splits/acdc_v1.json exists and check_splits is True, the load fails on any leakage.
    """
    root = Path(root)
    split = split_of(pid)
    if check_splits:
        spec = load_spec()
        if spec is not None:
            assert_not_leaked(pid, split, spec)
    folder = root / ("training" if split == "train" else "testing") / pid
    info = parse_info_cfg(folder / "Info.cfg")
    ed_1 = int(info["ED"])
    es_1 = int(info["ES"])
    ed, es = ed_1 - 1, es_1 - 1  # Info.cfg is 1-based; the package is 0-based

    img_ed = read_volume(folder / f"{pid}_frame{ed_1:02d}.nii.gz")
    img_es = read_volume(folder / f"{pid}_frame{es_1:02d}.nii.gz")
    gt_ed = folder / f"{pid}_frame{ed_1:02d}_gt.nii.gz"
    gt_es = folder / f"{pid}_frame{es_1:02d}_gt.nii.gz"
    mask_ed = read_volume(gt_ed, dtype=np.uint8).data if gt_ed.exists() else None
    mask_es = read_volume(gt_es, dtype=np.uint8).data if gt_es.exists() else None

    cine = None
    if with_cine:
        cine = read_volume(folder / f"{pid}_4d.nii.gz").data

    if img_ed.spacing != img_es.spacing:
        raise ValueError(f"{pid}: ED/ES spacing differ: {img_ed.spacing} vs {img_es.spacing}")

    known = {"ED", "ES", "Group", "Height", "Weight", "NbFrame"}
    extra = {k: v for k, v in info.items() if k not in known}
    return Patient(
        pid=pid,
        split=split,
        # Test Group is never exposed as a model input; see M0 Data Contract.
        group=info.get("Group") if split == "train" else None,
        height_cm=float(info["Height"]),
        weight_kg=float(info["Weight"]),
        ed=ed,
        es=es,
        n_frames=int(info["NbFrame"]),
        cine=cine,
        img_ed=img_ed.data,
        img_es=img_es.data,
        mask_ed=mask_ed,
        mask_es=mask_es,
        spacing=img_ed.spacing,
        affine=img_ed.affine,
        extra=extra,
    )
