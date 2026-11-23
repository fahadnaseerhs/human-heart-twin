"""S0-19: image and mask in each patient share one affine. Prints any patient where they differ.

Writes reports/tables/affine_check.md and exits 1 if any patient differs.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

import numpy as np

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO / "src"))

from hearttwin.io.acdc import split_of  # noqa: E402
from hearttwin.io.nifti import read_volume  # noqa: E402


def main() -> int:
    root = Path(os.environ["HEARTTWIN_DATA"])
    rows, bad = [], []
    for split_dir in ("training", "testing"):
        for folder in sorted((root / split_dir).glob("patient*")):
            pid = folder.name
            ed_frames = [f for f in folder.glob(f"{pid}_frame*_gt.nii.gz")]
            for gt in sorted(ed_frames):
                frame_name = gt.name.replace("_gt.nii.gz", ".nii.gz")
                image = folder / frame_name
                if not image.exists():
                    bad.append((pid, gt.name, "image missing"))
                    continue
                a = np.asarray(read_volume(image).affine)
                b = np.asarray(read_volume(gt).affine)
                same = np.allclose(a, b, atol=1e-4)
                rows.append((pid, split_of(pid), gt.name, same))
                if not same:
                    bad.append((pid, gt.name, "affine differs"))
    out = REPO / "reports" / "tables" / "affine_check.md"
    out.parent.mkdir(parents=True, exist_ok=True)
    lines = [
        "# Image/mask affine check (S0-19)",
        "",
        f"Pairs checked: {len(rows)}. Differences: {len(bad)}.",
        "",
    ] + [f"- {p}: {n} {'identical' if s else 'DIFFERENT'}" for p, _, n, s in rows if not s]
    if bad:
        lines += ["", "## Problems", ""] + [f"- {p} {n}: {msg}" for p, n, msg in bad]
    out.write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
    print(f"{len(rows)} image/mask pairs, {len(bad)} problems -> {out}")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
