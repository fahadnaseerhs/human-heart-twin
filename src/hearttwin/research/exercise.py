"""Schilling v1.1.0 LV-only pilot. Explicitly limited to two non-reversed stacks.

A uses the supplied end-expiratory index. There is no such index at maximal
stress. The exploratory B endpoint therefore uses alternating manual frames
averaged within phase at ALL stages, with respiratory mixing flagged.
"""

from __future__ import annotations

import argparse
import re
import tarfile
from pathlib import Path
from typing import Literal

import numpy as np

from .case import BUNDLES, Volumes
from .forecast import Plan, Reading, Session, fit_trend, freeze
from .verify import verify

STAGES = {"rest": "rt", "first": "rt_stress", "second": "rt_maxstress"}
DEV = "vol05"
PILOT = "vol09"


def member(path: Path, name: str) -> str:
    # Never unpack arbitrary archive paths. Only parse the requested stage.
    with tarfile.open(path, "r|gz") as archive:
        for item in archive:
            if item.name == name and item.isfile() and item.size < 8_000_000:
                stream = archive.extractfile(item)
                if stream is not None:
                    return stream.read().decode("latin1")
    raise ValueError(f"Missing {name}")


def lv_areas(text: str):
    """Medis XYCONTOUR class 0, polygon area in mm² and centre spacing in mm."""

    def values(key, suffix):
        match = re.search(r"^" + key + "=([0-9.x]+)" + suffix + r"\s*$", text, re.MULTILINE)
        if not match:
            raise ValueError("Invalid or missing geometry " + key)
        return np.array([float(n) for n in match[1].split("x")])

    shape = values("Image_resolution", "")
    fov = values("Field_of_view", " mm")
    thickness, gap = values("Slicethickness", " mm")[0], values("Slicegap", " mm")[0]
    if not np.isclose(thickness, 6) or not np.isclose(gap, 0.6):
        raise ValueError("Unexpected slice thickness or gap")
    dz = thickness + gap
    if not np.array_equal(shape, [160, 160]) or not np.allclose(fov, [256, 256]) or not np.isclose(dz, 6.6):
        raise ValueError("Unexpected real-time grid")
    areas = {}
    outlines = set()
    for block in text.split("[XYCONTOUR]")[1:]:
        lines = block.strip().splitlines()
        z, frame, label, scale = lines[0].split()
        key = (int(z), int(frame))
        outlines.add(key)
        if label != "0":
            continue
        n = int(lines[1])
        xy = np.array([list(map(float, row.split())) for row in lines[2 : 2 + n]])
        if float(scale) != 1 or n < 3 or xy.shape != (n, 2) or not np.all((xy >= 0) & (xy < shape)) or key in areas:
            raise ValueError("Invalid or duplicate LV contour")
        x, y = (xy * fov / shape).T
        areas[key] = abs(x @ np.roll(y, 1) - y @ np.roll(x, 1)) / 2
    if not areas:
        raise ValueError("Missing LV contour series")
    return areas, outlines, dz


def indexed(areas, outlines, index):
    sections = index.strip().split("ES")
    if len(sections) != 2 or not sections[0].startswith("ED"):
        raise ValueError("Malformed ED/ES index")
    totals = []
    flags = []
    seen = set()
    for phase, part in zip(("ED", "ES"), (sections[0][2:], sections[1]), strict=True):
        keys = [tuple(map(int, line.split())) for line in part.strip().splitlines()]
        if seen.intersection(keys):
            raise ValueError("ED and ES cannot share a slice/frame")
        seen.update(keys)
        slices = [k[0] for k in keys]
        if not keys or any(k not in outlines for k in keys) or slices != list(range(min(slices), max(slices) + 1)):
            raise ValueError("Index does not match contours")
        valid = [k for k in keys if k in areas]
        if not valid or any(k not in areas for k in keys[1:-1]):
            raise ValueError("Missing interior LV slice")
        if len(valid) != len(keys):
            flags.append(f"{phase} excludes {len(keys) - len(valid)} edge slice(s) without LV")
        totals.append(sum(areas[k] for k in valid))
    return totals, flags


def alternating(areas, outlines):
    totals = np.zeros(2)
    flags = ["Exploratory alternating ED/ES means. Respiratory phases mixed."]
    used = []
    for z in sorted({k[0] for k in areas}):
        keys = sorted(k for k in outlines if k[0] == z)
        groups = [[areas[k] for k in keys[i::2] if k in areas] for i in range(2)]
        if not all(groups):
            flags.append(f"Slice {z} excluded, unpaired LV")
            continue
        used.append(z)
        totals += sorted(map(np.mean, groups), reverse=True)
    if not used or used != list(range(min(used), max(used) + 1)):
        raise ValueError("Missing interior phase pairs")
    return totals, flags


def acquisition(
    folder: Path, pid: str, stage: Literal["rest", "first", "second"], experiment: Literal["A", "B"]
) -> Reading:
    if pid not in (DEV, PILOT):
        raise ValueError("Only audited non-reversed pilot stacks supported")
    stem = pid + "_" + STAGES[stage]
    file = stem + "_manual.txt"
    raw = member(folder / "contours.tgz", "contour_files/" + file)
    areas, outlines, dz = lv_areas(raw)
    if experiment == "A":
        index = member(folder / "indexes.tgz", "end_expiration_indexes/" + stem + ".txt")
        totals, flags = indexed(areas, outlines, index)
        protocol = "rt-end-expiration"
    else:
        totals, flags = alternating(areas, outlines)
        protocol = "rt-alternating-exploratory"
    ed, es = np.asarray(totals) * dz / 1000
    identity = Session(
        participant=pid,
        session="zenodo10639392-" + pid,
        protocol=protocol,
        posture="supine",
        activity="ergometer",
        chamber="LV",
        workload_unit="stage",
    )
    return Reading(
        identity=identity,
        stage=stage,
        workload=list(STAGES).index(stage),
        source="10639392/" + file,
        origin="image-derived",
        quality=tuple(flags),
        volumes=Volumes(edv_ml=ed, esv_ml=es),
    )


def pilot(folder: Path, experiment: Literal["A", "B"]) -> Path:
    def read(pid, stage):
        return acquisition(folder, pid, stage, experiment)

    trend = fit_trend([(read(DEV, "rest"), read(DEV, "first"))], "10639392/" + DEV + " manual rest and stress")
    calibrated = experiment == "B"
    plan = Plan(
        experiment=experiment,
        rest=read(PILOT, "rest"),
        trend=trend,
        first=read(PILOT, "first") if calibrated else None,
        target="second" if calibrated else "first",
        workload=2 if calibrated else 1,
    )
    path = freeze(plan, BUNDLES / "studies")
    print(path, flush=True)
    observation = read(PILOT, plan.target)
    obs = path.parent / "target.json"
    obs.write_text(observation.model_dump_json(), encoding="utf8")
    print(verify(path, obs)["errors"])
    return path


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("experiment", choices=["A", "B"])
    args = parser.parse_args()
    pilot(args.folder, args.experiment)
