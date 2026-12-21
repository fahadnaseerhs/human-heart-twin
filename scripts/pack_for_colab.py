"""Build the single archive that goes to Google Drive for the M2 fold-0 run.

Why an archive and not a git clone: the repository is not pushed yet (M0-T1
AC-3), so Colab cannot fetch it. When it is pushed, the notebook's clone path
becomes the better option and this script is only needed for the data.

Why the prepared cache and not the raw ACDC: the cache is 315 MB against 2.3 GB,
and it is exactly what `load_prepared` reads, so Colab does no preprocessing at
all. The cache is derived data -- the archive records the commit and the target
spacing it was built from, so the run is reproducible.

    python scripts/pack_for_colab.py --fold 0
    python scripts/pack_for_colab.py --fold 0 --code-only    # after the repo is pushed
"""

from __future__ import annotations

import argparse
import hashlib
import json
import zipfile
from datetime import datetime, timezone
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]

#: Everything needed to install the package and run training. No outputs, no venv.
CODE_PATHS = ("src", "configs", "splits", "tests", "scripts", "pyproject.toml", "README.md")

EXCLUDE_DIRS = {"__pycache__", ".pytest_cache", ".ruff_cache", ".venv", ".git", "egg-info"}


def _keep(path: Path) -> bool:
    parts = set(path.parts)
    if parts & EXCLUDE_DIRS:
        return False
    return not any(p.endswith(".egg-info") for p in path.parts)


def iter_code_files() -> list[Path]:
    files: list[Path] = []
    for entry in CODE_PATHS:
        target = REPO / entry
        if target.is_file():
            files.append(target)
        elif target.is_dir():
            files.extend(p for p in target.rglob("*") if p.is_file() and _keep(p.relative_to(REPO)))
    return files


def fold_cache_files(fold: int, target_spacing: float) -> list[Path]:
    from hearttwin.seg.dataset import fold_pids
    from hearttwin.seg.preprocess import cache_dir

    directory = cache_dir(target_spacing)
    pids = fold_pids(fold, "train") + fold_pids(fold, "val")
    missing = [pid for pid in pids if not (directory / f"{pid}.npz").exists()]
    if missing:
        raise SystemExit(
            f"{len(missing)} patient(s) are not in {directory}: {missing[:5]}...\n"
            "Run `hearttwin seg stats --fold {fold}` against the raw ACDC data first."
        )
    return [directory / f"{pid}.npz" for pid in pids]


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fold", type=int, default=0)
    parser.add_argument("--target-spacing", type=float, default=1.5)
    parser.add_argument("--out", default=None)
    parser.add_argument("--code-only", action="store_true", help="skip the cache (repo already pushed, data on Drive)")
    args = parser.parse_args(argv)

    from hearttwin.utils import git_state

    commit, dirty = git_state()
    out = Path(args.out or REPO / "outputs" / f"colab_fold{args.fold}.zip")
    out.parent.mkdir(parents=True, exist_ok=True)

    code = iter_code_files()
    cache = [] if args.code_only else fold_cache_files(args.fold, args.target_spacing)

    manifest = {
        "created_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "commit": commit,
        "dirty_working_tree": dirty,
        "fold": args.fold,
        "target_spacing": args.target_spacing,
        "n_code_files": len(code),
        "n_cache_files": len(cache),
        "cache_note": (
            "Derived data: prepared ACDC patients (resampled to the target in-plane spacing and "
            "z-scored). Regenerate with `hearttwin seg stats --fold N` against the raw ACDC."
        ),
    }

    print(f"commit {commit}{' (DIRTY working tree)' if dirty else ''}")
    print(f"{len(code)} code files, {len(cache)} cache files -> {out}")

    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for path in code:
            z.write(path, Path("heart-twin") / path.relative_to(REPO))
        for path in cache:
            z.write(path, Path("heart-twin/outputs/cache") / path.parent.name / path.name)
        z.writestr("heart-twin/COLAB_MANIFEST.json", json.dumps(manifest, indent=2))

    size_mb = out.stat().st_size / 1024 / 1024
    digest = hashlib.sha256(out.read_bytes()).hexdigest()[:16]
    print(f"wrote {out}  ({size_mb:.0f} MB, sha256 {digest}...)")
    print()
    print("Next: upload it to Google Drive, then open notebooks/colab_m2_fold0.ipynb in Colab.")
    if dirty:
        print("NOTE: the working tree is dirty, so this archive is not reproducible from the commit alone.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
