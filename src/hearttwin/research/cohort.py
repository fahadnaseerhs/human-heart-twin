"""Locked staged replay of the Schilling healthy-volunteer LV exercise experiment."""

import argparse
import hashlib
import json
import tarfile
from pathlib import Path
from typing import Literal

import numpy as np

from .case import BUNDLES, Volumes
from .exercise import STAGES, alternating, indexed, lv_areas, member
from .forecast import Plan, Reading, Session, digest, fit_trend, save_forecast
from .physiology import learn, revised, simulate
from .verify import verify

DEV = ("vol01", "vol02", "vol03", "vol04", "vol05", "vol06")
EVAL = ("vol07", "vol08", "vol10", "vol11", "vol12", "vol13", "vol14", "vol15")
NO_MAX = {"vol05", "vol11", "vol13"}
REVERSED = {"vol07", "vol08", "vol11", "vol12", "vol13"}
CHECKSUMS = {"contours.tgz": "9c5c5277548072ee90b3db2b60c4af21", "indexes.tgz": "3c6fe89be4235e482eb315c70a478f43"}
MODEL = "personalized-0d"


def rate(areas, outlines):
    intervals = []
    for z in sorted({k[0] for k in areas}):
        keys = sorted(k for k in outlines if k[0] == z)
        groups = [[k for k in keys[i::2] if k in areas] for i in range(2)]
        if all(groups):
            ed = max(groups, key=lambda group: np.mean([areas[k] for k in group]))
            intervals.extend(np.diff([k[1] for k in ed]))
    if not intervals or min(intervals) <= 0:
        raise ValueError("Insufficient ED timing")
    return float(60 / (np.mean(intervals) * 0.03328))


def read_stage(folder, requests, readings):
    wanted = {"contour_files/" + pid + "_" + STAGES[stage] + "_manual.txt": (pid, stage) for pid, stage in requests}
    with tarfile.open(folder / "contours.tgz", "r|gz") as archive:
        for item in archive:
            if item.name not in wanted:
                continue
            pid, stage = wanted.pop(item.name)
            stream = archive.extractfile(item) if item.isfile() and item.size < 8000000 else None
            if stream is None:
                raise ValueError(item.name)
            raw = stream.read().decode("latin1")
            areas, outlines, dz = lv_areas(raw)
            bpm = rate(areas, outlines)
            for exp in ("A", "B"):
                if exp == "A":
                    if stage == "second":
                        continue
                    # The released ES index refers to a missing manual annotation.
                    if (pid, stage) == ("vol14", "first") and (10, 76) not in outlines:
                        continue
                    index = member(
                        folder / "indexes.tgz", "end_expiration_indexes/" + pid + "_" + STAGES[stage] + ".txt"
                    )
                    n = raw.count("selection.slice_")
                    if pid in REVERSED:
                        a = {(n - z - 1, f): v for (z, f), v in areas.items()}
                        o = {(n - z - 1, f) for z, f in outlines}
                    else:
                        a, o = areas, outlines
                    try:
                        volumes, flags = indexed(a, o, index)
                    except ValueError as exc:
                        raise ValueError((pid, stage, n, min(o), max(o), str(exc))) from exc
                    method = "rt-end-expiration"
                else:
                    if pid in NO_MAX:
                        continue
                    volumes, flags = alternating(areas, outlines)
                    method = "rt-alternating-exploratory"
                ed, es = np.asarray(volumes) * dz / 1000
                readings[exp, pid, stage] = Reading(
                    identity=Session(
                        participant=pid,
                        session="zenodo10639392-" + pid,
                        protocol=method,
                        posture="supine",
                        activity="ergometer",
                        chamber="LV",
                        workload_unit="stage",
                    ),
                    stage=stage,
                    workload=list(STAGES).index(stage),
                    source="10639392/" + item.name,
                    origin="image-derived",
                    quality=tuple(flags),
                    volumes=Volumes(
                        edv_ml=ed,
                        esv_ml=es,
                        hr_bpm=bpm,
                        rate_source="Estimated within-slice ED intervals, 33.28 ms/frame",
                    ),
                )
            if not wanted:
                return
    raise ValueError(f"Missing files {wanted}")


def summary(rows):
    samples = np.random.default_rng(10639392).integers(len(rows), size=(10000, len(rows)))
    names = list(rows[0]["forecast"]["models"])
    out = {}
    for metric in ("edv", "esv", "sv", "ef"):

        def errors(name, key=metric):
            return np.array([r["report"]["errors"][name][key]["absolute"] for r in rows])

        after = errors(MODEL)
        out[metric] = {}
        for name in names:
            before = errors(name)
            delta = after - before
            out[metric][name] = dict(
                mae=float(before.mean()),
                delta=float(delta.mean()),
                interval=np.quantile(delta[samples].mean(axis=1), [0.025, 0.975]).tolist(),
                wins=int(sum(delta < 0)),
            )
    return out


def persist(forecast, folder):
    # A resumed run must reuse identical locked forecasts, including the original timestamps.
    for path in folder.glob("*/forecast.json"):
        data = path.read_bytes()
        if digest(data) != path.parent.name:
            raise ValueError("Forecast modified")
        previous = json.loads(data)
        previous.pop("frozen_at")
        if previous == json.loads(json.dumps(forecast, allow_nan=False)):
            return path
    return save_forecast(forecast, folder)


def run(folder: Path, root: Path, *, revision: bool = False):
    for file, expected in CHECKSUMS.items():
        with (folder / file).open("rb") as f:
            if hashlib.file_digest(f, "md5").hexdigest() != expected:
                raise ValueError("Archive mismatch " + file)
    readings: dict[tuple[str, str, str], Reading] = {}
    read_stage(
        folder,
        [(p, s) for p in DEV for s in STAGES if s != "second" or p not in NO_MAX] + [(p, "rest") for p in EVAL],
        readings,
    )
    experiments: tuple[tuple[Literal["A", "B"], Literal["first", "second"]], ...] = (("A", "first"), ("B", "second"))
    for exp, target in experiments:
        dev = [p for p in DEV if exp == "A" or p not in NO_MAX]
        test = [p for p in EVAL if exp == "A" or p not in NO_MAX]
        start = "rest" if exp == "A" else "first"
        trend = fit_trend([(readings[exp, p, "rest"], readings[exp, p, "first"]) for p in dev], "10639392 development")
        response = learn([(readings[exp, p, start], readings[exp, p, target]) for p in dev])
        print(exp, response, flush=True)
        frozen = {}
        for p in test:
            plan = Plan(
                experiment=exp,
                target=target,
                workload=1 if exp == "A" else 2,
                rest=readings[exp, p, "rest"],
                first=readings[exp, p, "first"] if exp == "B" else None,
                trend=trend,
            )
            frozen[p] = persist((revised if revision else simulate)(plan, response), root / exp)
            print("Frozen", exp, p, frozen[p].parent.name[:10], flush=True)
        if any(digest(path.read_bytes()) != path.parent.name for path in frozen.values()):
            raise ValueError("Forecast modified before cohort reveal")
        read_stage(folder, [(p, target) for p in test], readings)
        rows = []
        excluded = {}
        for p, path in frozen.items():
            if (exp, p, target) not in readings:
                excluded[p] = "ES slice 10, frame 76 missing from manual contours"
                continue
            obs = path.parent / "observation.json"
            target_json = readings[exp, p, target].model_dump_json()
            if obs.exists():
                if json.loads(obs.read_bytes()) != json.loads(target_json):
                    raise ValueError("Existing observation mismatch")
            else:
                obs.write_text(target_json, encoding="utf8")
            report = verify(path, obs, replay=True)
            rows.append(dict(forecast=json.loads(path.read_bytes()), report=report))
        results = summary(rows)
        print(exp, json.dumps(results), flush=True)
        pack = dict(experiment=exp, rows=rows, summary=results, excluded=excluded)
        data = json.dumps(pack, allow_nan=False).encode()
        key = digest(data)
        (root / exp / (key + ".json")).write_bytes(data)
        (root / (exp + ".json")).write_text(
            json.dumps(
                dict(key=key, experiment=exp, forecasts=[json.loads(path.read_bytes()) for path in frozen.values()])
            ),
            encoding="utf8",
        )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--revision", action="store_true")
    args = parser.parse_args()
    run(args.folder, BUNDLES / ("revision" if args.revision else "physiology"), revision=args.revision)
