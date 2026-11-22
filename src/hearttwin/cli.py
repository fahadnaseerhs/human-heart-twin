"""Command-line entry point: `hearttwin <command>`."""

from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path

from hearttwin import __version__


def git_commit_short() -> str:
    """Return the 7-character commit of the checkout this package runs from, or 'unknown'."""
    try:
        result = subprocess.run(
            ["git", "rev-parse", "--short=7", "HEAD"],
            cwd=Path(__file__).resolve().parent,
            capture_output=True,
            text=True,
            check=True,
        )
    except (OSError, subprocess.CalledProcessError):
        return "unknown"
    return result.stdout.strip() or "unknown"


def version_string() -> str:
    return f"hearttwin {__version__} (commit {git_commit_short()})"


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="hearttwin", description="Heart twin toolkit.")
    parser.add_argument("--version", action="version", version=version_string())
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    parser.parse_args(argv)  # --version prints and exits here
    parser.print_help()
    return 0


if __name__ == "__main__":
    sys.exit(main())
