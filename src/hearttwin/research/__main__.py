"""CLI for offline case generation, forecasting and independent verification."""

import argparse
import json
from pathlib import Path

from .case import BUNDLES, ROOT, build_case
from .flow import reference
from .forecast import Plan, freeze
from .verify import verify


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(required=True, dest="command")
    commands.add_parser("case").add_argument("participants", nargs="+")
    commands.add_parser("freeze").add_argument("plan", type=Path)
    check = commands.add_parser("verify")
    check.add_argument("forecast", type=Path)
    check.add_argument("observation", type=Path)
    commands.add_parser("reference-flow")
    args = parser.parse_args()
    if args.command == "case":
        for pid in args.participants:
            result = build_case(pid)
            print(pid, result.chambers, result.quality)
    elif args.command == "freeze":
        print(freeze(Plan.model_validate_json(args.plan.read_bytes()), BUNDLES / "studies"))
    elif args.command == "verify":
        print(verify(args.forecast, args.observation)["errors"])
    else:
        path = ROOT / "outputs/closedLoopHeart_singleVessel.json"
        path.parent.mkdir(exist_ok=True)
        payload = reference(path)
        BUNDLES.mkdir(exist_ok=True, parents=True)
        (BUNDLES / "reference-flow.json").write_text(json.dumps(payload, allow_nan=False))
        print("Upstream reference only, net mL", payload["sections"]["in"]["net_ml"])


if __name__ == "__main__":
    main()
