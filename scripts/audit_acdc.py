"""Audit the ACDC folder: one row per patient, plus field and spacing summaries.

Writes reports/tables/data_audit.md. Run after make_manifest.py --check.
"""

from __future__ import annotations

import collections
import os
import sys
from pathlib import Path

import numpy as np

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO / "src"))

from hearttwin.io.acdc import load_patient, parse_info_cfg  # noqa: E402


def discover(root: Path) -> list[tuple[str, str]]:
    out = []
    for split_dir in ("training", "testing"):
        d = root / split_dir
        if d.is_dir():
            for p in sorted(d.iterdir()):
                if p.is_dir() and p.name.startswith("patient"):
                    out.append((p.name, split_dir))
    return out


def main() -> int:
    root = Path(os.environ["HEARTTWIN_DATA"])
    rows, errors = [], []
    field_counts: collections.Counter = collections.Counter()
    for pid, _ in discover(root):
        try:
            p = load_patient(pid, root)
        except Exception as exc:  # report every failure, do not stop
            errors.append((pid, repr(exc)))
            continue
        info = parse_info_cfg(root / ("training" if p.split == "train" else "testing") / pid / "Info.cfg")
        field_counts.update(info.keys())
        classes = sorted(int(c) for c in np.unique(p.mask_ed)) if p.mask_ed is not None else []
        rows.append(
            {
                "pid": pid,
                "split": p.split,
                "group": p.group or "-",
                "test_group_in_source": info.get("Group", "-") if p.split == "test" else "",
                "frames": p.n_frames,
                "ed": p.ed + 1,
                "es": p.es + 1,
                "slices": p.img_ed.shape[0],
                "hw": f"{p.img_ed.shape[1]}x{p.img_ed.shape[2]}",
                "dz": p.spacing[0],
                "dy": round(p.spacing[1], 3),
                "dx": round(p.spacing[2], 3),
                "height": p.height_cm,
                "weight": p.weight_kg,
                "classes_ed": ",".join(map(str, classes)),
                "mask_ed": p.mask_ed is not None,
                "mask_es": p.mask_es is not None,
            }
        )

    train = [r for r in rows if r["split"] == "train"]
    test = [r for r in rows if r["split"] == "test"]
    spacing_dist = collections.Counter(r["dz"] for r in rows)
    lines = [
        "# ACDC data audit",
        "",
        f"Source: `{root}` (training/ and testing/). Patients loaded: {len(rows)}, load errors: {len(errors)}.",
        f"Training: {len(train)} (expected 100). Test: {len(test)} (expected 50).",
        "",
        "## Info.cfg fields present (count over patients)",
        "",
    ]
    lines += [f"- `{k}`: {v}" for k, v in sorted(field_counts.items())]
    lines += [
        "",
        "Sex is not a key in any Info.cfg: "
        + ("yes" if any(k.lower() == "sex" for k in field_counts) else "no (confirmed)"),
        "",
        "## Slice spacing dz (mm), patients per value",
        "",
    ]
    lines += [f"- {dz} mm: {n}" for dz, n in sorted(spacing_dist.items())]
    lines += ["", "## Group counts (training only; test Group is not used)", ""]
    lines += [f"- {g}: {n}" for g, n in sorted(collections.Counter(r["group"] for r in train).items())]
    lines += ["", "## Per patient", ""]
    cols = (
        "pid | split | group | test Group (source) | frames | ED | ES | slices | HxW | "
        "dz | dy | dx | height | weight | classes ED | mask ED | mask ES"
    )
    lines.append("| " + cols + " |")
    lines.append("|" + "---|" * 17)
    for r in rows:
        lines.append(
            "| "
            + " | ".join(
                str(r[k])
                for k in (
                    "pid",
                    "split",
                    "group",
                    "test_group_in_source",
                    "frames",
                    "ed",
                    "es",
                    "slices",
                    "hw",
                    "dz",
                    "dy",
                    "dx",
                    "height",
                    "weight",
                    "classes_ed",
                    "mask_ed",
                    "mask_es",
                )
            )
            + " |"
        )
    if errors:
        lines += ["", "## Load errors", ""] + [f"- {pid}: {msg}" for pid, msg in errors]

    out = REPO / "reports" / "tables" / "data_audit.md"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
    print(f"{len(rows)} rows, {len(errors)} errors, train={len(train)} test={len(test)} -> {out}")
    return 0 if not errors else 1


if __name__ == "__main__":
    sys.exit(main())
