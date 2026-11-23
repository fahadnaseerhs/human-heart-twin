"""Write or check a SHA-256 manifest of the ACDC data folder.

The data never enters git. Only the manifest (data/MANIFEST.sha256) is committed.

    python scripts/make_manifest.py                 # write data/MANIFEST.sha256
    python scripts/make_manifest.py --check         # verify, exit 1 on any mismatch
"""

from __future__ import annotations

import argparse
import hashlib
import os
import re
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
MANIFEST = REPO / "data" / "MANIFEST.sha256"
PATIENT_DIR = re.compile(r"^patient\d{3}$")


def data_root() -> Path:
    root = os.environ.get("HEARTTWIN_DATA")
    if not root:
        sys.exit("HEARTTWIN_DATA is not set")
    return Path(root)


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def scan(root: Path) -> dict[str, str]:
    files = {}
    for path in sorted(p for p in root.rglob("*") if p.is_file()):
        files[path.relative_to(root).as_posix()] = sha256(path)
    return files


def count_patients(root: Path) -> int:
    ids = set()
    for split in ("training", "testing"):
        d = root / split
        if d.is_dir():
            ids |= {p.name for p in d.iterdir() if p.is_dir() and PATIENT_DIR.match(p.name)}
    return len(ids)


def write(root: Path) -> None:
    files = scan(root)
    MANIFEST.parent.mkdir(parents=True, exist_ok=True)
    with MANIFEST.open("w", encoding="utf-8", newline="\n") as f:
        for rel, digest in files.items():
            f.write(f"{digest}  {rel}\n")
    print(f"wrote {len(files)} entries, {count_patients(root)} patients -> {MANIFEST}")


def check(root: Path, expect_patients: int) -> int:
    recorded = {}
    for line in MANIFEST.read_text(encoding="utf-8").splitlines():
        digest, rel = line.split("  ", 1)
        recorded[rel] = digest
    current = scan(root)
    mismatches = [r for r in recorded if current.get(r) != recorded[r]]
    extra = [r for r in current if r not in recorded]
    patients = count_patients(root)
    print(f"{patients} patients, {len(recorded)} entries, {len(mismatches)} mismatches, {len(extra)} unlisted")
    for r in mismatches[:20]:
        print("  MISMATCH", r)
    for r in extra[:20]:
        print("  UNLISTED", r)
    ok = patients == expect_patients and not mismatches and not extra
    if patients != expect_patients:
        print(f"  expected {expect_patients} patients")
    return 0 if ok else 1


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--expect", type=int, default=150, help="expected patient count")
    args = ap.parse_args()
    root = data_root()
    if args.check:
        return check(root, args.expect)
    write(root)
    return 0


if __name__ == "__main__":
    sys.exit(main())
