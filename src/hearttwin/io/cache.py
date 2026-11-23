"""Optional per-patient cache (S0-23): outputs/cache/<pid>.npz for fast training loads.

The cache stores exactly what load_patient returns for the arrays and metadata, so a cached
load and a fresh load are interchangeable. It never stores anything outside outputs/.
"""

from __future__ import annotations

from pathlib import Path

import numpy as np

from hearttwin.io.acdc import Patient, load_patient

REPO = Path(__file__).resolve().parents[3]
CACHE_DIR = REPO / "outputs" / "cache"


def cache_path(pid: str, cache_dir: Path = CACHE_DIR) -> Path:
    return Path(cache_dir) / f"{pid}.npz"


def write_cache(p: Patient, cache_dir: Path = CACHE_DIR) -> Path:
    path = cache_path(p.pid, cache_dir)
    path.parent.mkdir(parents=True, exist_ok=True)
    arrays = {"img_ed": p.img_ed, "img_es": p.img_es, "affine": p.affine}
    if p.mask_ed is not None:
        arrays["mask_ed"] = p.mask_ed
    if p.mask_es is not None:
        arrays["mask_es"] = p.mask_es
    if p.cine is not None:
        arrays["cine"] = p.cine
    meta = np.array(
        [p.pid, p.split, p.group or "", p.height_cm, p.weight_kg, p.ed, p.es, p.n_frames, *p.spacing],
        dtype=object,
    )
    np.savez_compressed(path, meta=meta, **arrays)
    return path


def read_cache(pid: str, cache_dir: Path = CACHE_DIR) -> Patient:
    z = np.load(cache_path(pid, cache_dir), allow_pickle=True)
    m = z["meta"]
    return Patient(
        pid=str(m[0]),
        split=str(m[1]),
        group=str(m[2]) or None,
        height_cm=float(m[3]),
        weight_kg=float(m[4]),
        ed=int(m[5]),
        es=int(m[6]),
        n_frames=int(m[7]),
        cine=z["cine"] if "cine" in z.files else None,
        img_ed=z["img_ed"],
        img_es=z["img_es"],
        mask_ed=z["mask_ed"] if "mask_ed" in z.files else None,
        mask_es=z["mask_es"] if "mask_es" in z.files else None,
        spacing=(float(m[8]), float(m[9]), float(m[10])),
        affine=z["affine"],
        extra={},
    )


def load_cached_or_fresh(pid: str, root: Path, cache_dir: Path = CACHE_DIR, **kwargs) -> Patient:
    if cache_path(pid, cache_dir).exists():
        return read_cache(pid, cache_dir)
    p = load_patient(pid, root, **kwargs)
    write_cache(p, cache_dir)
    return p
