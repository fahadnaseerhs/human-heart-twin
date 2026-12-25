"""The AI's outlines on every picture of the dashboard's moving MRI.

    python scripts/build_cine_outlines.py C:/data/acdc_official patient001 patient021

Uses each patient's held-out fold model, on the same middle slice as ``cine.png``. The outlines at
the full and squeezed moments are checked against the saved masks. Test patients are refused.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import nibabel as nib
import numpy as np
import torch
from skimage.measure import find_contours

from hearttwin.io.acdc import load_patient, split_of
from hearttwin.seg.infer import load_checkpoint, predict_probabilities, probabilities_to_native
from hearttwin.seg.preprocess import normalise_volume, resample_inplane

REPO = Path(__file__).resolve().parents[1]
BUNDLES = REPO / "viewer" / "bundles"
PARTS = {"RV": (1,), "MYO": (2, 3), "LV": (3,)}  # the wall's outline is its outer edge


def outline(mask: np.ndarray) -> dict[str, list]:
    out = {}
    for name, labels in PARTS.items():
        lines = find_contours(np.pad(np.isin(mask, labels).astype(float), 1), 0.5)
        out[name] = [(line[:, ::-1] - 0.5).round(1).tolist() for line in lines if len(line) > 8]
    return out


def dice(a: np.ndarray, b: np.ndarray) -> float:
    return float(2 * ((a == b) & (a > 0)).sum() / max(1, (a > 0).sum() + (b > 0).sum()))


def build(root: Path, pid: str) -> dict:
    if split_of(pid) != "train":
        raise SystemExit(f"Refusing {pid}: it is one of the 50 guarded test patients.")
    folder = BUNDLES / pid
    fold = json.loads((folder / "bundle.json").read_text(encoding="utf-8"))["patient"]["holdout_fold"]
    p = load_patient(pid, root, with_cine=True)
    z = p.cine.shape[1] // 2
    model, state = load_checkpoint(checkpoint(fold), torch.device("cpu"))
    ts = float(state.get("target_spacing", 1.5))
    frames, masks = [], []
    for volume in p.cine.astype(np.float32):
        small, _, _ = resample_inplane(volume, None, p.spacing, target=ts)
        one = normalise_volume(small)[z : z + 1]
        probs = predict_probabilities(model, one, device=torch.device("cpu"), batch_size=1)
        native = probabilities_to_native(probs, (p.spacing[0], ts, ts), p.spacing, (1, *volume.shape[1:]))
        masks.append(np.argmax(native, 1)[0])
        frames.append(outline(masks[-1]))
    checks = {}
    for phase, frame in (("ed", p.ed), ("es", p.es)):
        saved = np.asarray(nib.load(folder / f"mask_model_{phase}.nii.gz").dataobj)[..., z].T
        checks[phase] = round(dice(masks[frame], saved), 4)
    if min(checks.values()) < 0.98:
        raise SystemExit(f"{pid}: the new outlines differ from the saved ones: {checks}")
    data = {"pid": pid, "slice": z, "source": "oof:baseline_5fold", "fold": fold, "frames": frames, "checks": checks}
    (BUNDLES / "real_heart" / f"{pid}-cine.json").write_text(json.dumps(data), encoding="utf-8")
    return checks


def checkpoint(fold: int) -> Path:
    sys.path.insert(0, str(REPO / "scripts"))
    from build_patient_bundle import CHECKPOINTS  # the same models the bundles use

    return CHECKPOINTS[fold]


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("root", type=Path)
    ap.add_argument("patients", nargs="+")
    args = ap.parse_args()
    for name in args.patients:
        print(name, build(args.root, name), flush=True)
