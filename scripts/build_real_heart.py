"""Build the hearts for ``viewer/real-heart.html``.

    python scripts/build_real_heart.py --example --patients patient001,patient021

Needs the prepared CT template (``--template``), the patient's viewer bundle
(``scripts/build_patient_bundle.py``) and the out-of-fold masks. The ML result is copied
from the bundle, never recomputed. Test patients (``patient101``..``patient150``) are refused.
"""

from __future__ import annotations

import argparse
import csv
import json
import sys
import time
from pathlib import Path
from typing import Any

import numpy as np
from scipy.spatial import cKDTree

from hearttwin.diagnosis.classifier import _align_proba, _candidate_specs
from hearttwin.diagnosis.features import FEATURE_COLUMNS, build_feature_table
from hearttwin.diagnosis.rules import CLASSES
from hearttwin.io.acdc import split_of
from hearttwin.io.cache import read_cache
from hearttwin.realheart.beat import example_beat, patient_beat
from hearttwin.realheart.fit import Fitted, fit_patient, outline_agreement, tet_volume_ml
from hearttwin.realheart.flow import solve_flow
from hearttwin.realheart.pack import Heart, Prepared, _smooth, to_page, write_heart
from hearttwin.realheart.scenario import FRONT, LOST, after_attack, simulate
from hearttwin.realheart.template import Template, signed_volume_ml
from hearttwin.regional.features import analyze_masks
from hearttwin.regional.sources import masks_for_source
from hearttwin.seg.dataset import load_splits

REPO = Path(__file__).resolve().parents[1]
BUNDLES = REPO / "viewer" / "bundles"
SOURCE = "oof:baseline_5fold"
WALLS = REPO / "outputs" / "regional" / "oof_baseline_5fold" / "features.csv"
# Which artery usually feeds each of the 16 wall areas (AHA 2002).
USUAL_ARTERY = {
    "front artery (LAD)": {1, 2, 7, 8, 13, 14},
    "right artery (RCA)": {3, 4, 9, 10, 15},
    "side artery (LCX)": {5, 6, 11, 12, 16},
}


def refuse_test_patient(pid: str) -> None:
    if split_of(pid) == "test":
        raise SystemExit(f"Refusing {pid}: it is one of the 50 guarded test patients.")


def load_bundle(pid: str) -> dict[str, Any]:
    path = BUNDLES / pid / "bundle.json"
    if not path.is_file():
        raise SystemExit(f"No saved ML result for {pid} at {path}. Run scripts/build_patient_bundle.py first.")
    return json.loads(path.read_text(encoding="utf-8"))


def card(bundle: dict[str, Any], sides: dict[str, float]) -> dict[str, Any]:
    """What the page's ML card shows, copied as saved."""
    model = bundle["modes"]["model"]
    d, c = model["diagnosis"], model["clinical_report"]
    flagged = {
        code: sorted({f["segment"] for f in model["regional"]["flags"] if f["code"] == code and f.get("segment")})
        for code in {f["code"] for f in model["regional"]["flags"]}
    }
    weak = set(flagged.get("LOW_THICKENING", []))
    feeds = max(USUAL_ARTERY, key=lambda k: len(USUAL_ARTERY[k] & weak)) if weak else None
    return {
        "pid": bundle["patient"]["pid"],
        "source": model["provenance"],
        "fold": bundle["patient"]["holdout_fold"],
        "top": d["top_class"],
        "probabilities": d["probabilities"],
        "lowConfidence": d["low_confidence"],
        "doctors": bundle["patient"]["true_group"],
        "model": d["model_name"],
        "reasons": [{k: a[k] for k in ("feature", "label", "value")} for a in d["top_attributions"][:3]],
        "flags": flagged,
        "usualArtery": feeds if d["top_class"] == "MINF" else None,
        "measured": {
            k: c[k]
            for k in (
                "lv_edv_ml",
                "lv_esv_ml",
                "lv_sv_ml",
                "lv_ef_pct",
                "rv_edv_ml",
                "rv_esv_ml",
                "rv_sv_ml",
                "rv_ef_pct",
                "lv_mass_g",
            )
        },
        "wall": [
            {"id": s["segment_id"], "name": s["name"], "mm": s["ed_thickness_mm"], "thickening": s["thickening_pct"]}
            for s in model["regional"]["segments"]
        ],
        "scanWarnings": bundle["temporal"]["qc_flags"],
        "outlets": sides,
    }


def wall_areas(t: Template, fitted: Fitted, regional) -> np.ndarray:
    """AHA area 1-16 for every left-wall node, 0 elsewhere, by the same rule M5 uses."""
    full, to_image = fitted.place
    img = to_image(fitted.P[t.lv])
    dz, dy, dx = regional.thickness_ed.spacing
    points, areas = [], []
    for s in regional.thickness_ed.slices:
        points.append(
            np.c_[np.full(len(s.angles_rad), s.slice_idx * dz), 25 * np.cos(s.angles_rad), 25 * np.sin(s.angles_rad)]
        )
        areas.append(regional.segment_map_ed.slice_segments[s.slice_idx])
    height = np.clip((img[:, 0] - full.z_apex) / full.length, 0, 1) * (len(full.centre) - 1)
    mid = np.stack([np.interp(height, np.arange(len(full.centre)), full.centre[:, i]) for i in range(2)], 1)
    ang = np.arctan2(img[:, 2] - mid[:, 1], img[:, 1] - mid[:, 0])
    near = cKDTree(np.concatenate(points)).query(np.c_[-img[:, 0], 25 * np.cos(ang), 25 * np.sin(ang)])[1]
    out = np.zeros(len(t.P), int)
    out[t.lv] = np.concatenate(areas)[near]
    return out


def wall_check(t: Template, P: np.ndarray, area: np.ndarray, saved: list[dict[str, Any]]) -> dict[str, float]:
    """Fitted wall thickness against the saved one, over the 16 areas."""
    height = t.h[t.endo_nodes] / t.length
    endo = t.endo_nodes[(height > 0.1) & (height < 0.9)]
    dist = cKDTree(P[t.epi_nodes]).query(P[endo])[0]
    off = [
        dist[area[endo] == s["segment_id"]].mean() - s["ed_thickness_mm"]
        for s in saved
        if (area[endo] == s["segment_id"]).sum() > 20
    ]
    return {"mean_abs_mm": float(np.abs(off).mean()), "worst_mm": float(np.abs(off).max()), "areas": len(off)}


def region(t: Template, area: np.ndarray, wanted: set[int]) -> np.ndarray:
    v = np.isin(area, list(wanted)).astype(float)
    if not wanted:
        return v
    v = _smooth(t.graph, v, 6)
    keep = np.zeros(len(v))
    keep[t.lv] = v[t.lv]
    return keep


def valve_sizes(t: Template, P: np.ndarray) -> dict[str, list[float]]:
    """Length and width in mm. A squeezed-flat valve means the fit went wrong there."""
    out = {}
    for name, tag in (("mitral", 7), ("tricuspid", 8), ("aortic", 9), ("pulmonary", 10)):
        p = P[t.nodes(tag)]
        out[name] = (np.linalg.svd(p - p.mean(0), compute_uv=False)[:2] * 4 / len(p) ** 0.5).round(1).tolist()
    return out


def page_origin(t: Template, prep: Prepared, P: np.ndarray) -> np.ndarray:
    q = P[prep.solid]
    return (q.max(0) + q.min(0)) / 2


def build_example(t: Template, prep: Prepared, out: Path) -> dict[str, Any]:
    zero = np.zeros(len(t.P))
    origin = page_origin(t, prep, t.P)
    flow = solve_flow(t, to_page(t.P - origin), to_page(t.X), to_page(t.DA))
    heart = Heart(t.P, t.X, t.DA, example_beat(), flow, origin, zero, zero, healed=False)
    checks = {
        "lv_full_ml": signed_volume_ml(t.P, t.cavity_faces("LV")),
        "rv_full_ml": signed_volume_ml(t.P, t.cavity_faces("RV")),
        "lv_tight_ml": signed_volume_ml(t.P + t.X, t.cavity_faces("LV")),
        "rv_tight_ml": signed_volume_ml(t.P + t.X, t.cavity_faces("RV")),
        "muscle_ml": tet_volume_ml(t.P, t.C[t.tag == 1]),
        "published": {"lv_full_ml": 120.0, "muscle_ml": 163.3, "rv_full_ml": 274.0},
        "flow": flow.checks,
    }
    write_heart(prep, heart, out, "example", {"checks": checks})
    return checks


def build_patient(t: Template, prep: Prepared, pid: str, out: Path) -> dict[str, Any]:
    refuse_test_patient(pid)
    bundle = load_bundle(pid)
    model = bundle["modes"]["model"]
    p = read_cache(pid)
    full, tight = masks_for_source(p, SOURCE)
    fitted = fit_patient(t, full, tight, p.spacing, model["clinical_report"])
    regional = analyze_masks(full, tight, p.spacing, pid=pid, source=SOURCE, affine=p.affine)
    area = wall_areas(t, fitted, regional)
    origin = page_origin(t, prep, fitted.P)
    flow = solve_flow(t, to_page(fitted.P - origin), to_page(fitted.X), to_page(fitted.DA))
    sides = {k: flow.checks["out_ml"]["SX"][k] for k in ("Aorta", "Lung artery")}
    info = card(bundle, sides)
    weak = region(t, area, set(info["flags"].get("LOW_THICKENING", [])))
    thick = region(t, area, set(info["flags"].get("HYPERTROPHY", [])))
    curve = bundle["temporal"]
    beat = patient_beat(curve["v_lv_ml"], curve["frame_indices"], bundle["patient"]["n_frames"])
    heart = Heart(fitted.P, fitted.X, fitted.DA, beat, flow, origin, weak, thick, healed=True, area=area)
    img = fitted.place[1]
    checks = {
        **fitted.checks,
        "wall": wall_check(t, fitted.P, area, model["regional"]["segments"]),
        "valves_mm": {"full": valve_sizes(t, fitted.P), "tight": valve_sizes(t, fitted.P + fitted.X)},
        "outline_full_mm": outline_agreement(t, fitted.P, img, full, p.spacing),
        "outline_tight_mm": outline_agreement(t, fitted.P + fitted.X, img, tight, p.spacing),
        "flow": flow.checks,
    }
    story = build_attack(t, prep, pid, out, fitted, heart, area, info)
    write_heart(prep, heart, out, pid, {"checks": checks, "card": info, "story": story})
    return checks


def learned_response() -> list[dict[str, Any]]:
    """How volunteers' hearts answered two workloads, as the exercise study learned it."""
    out = []
    for key in "AB":
        path = BUNDLES / "physiology" / f"{key}.json"
        if not path.is_file():
            raise SystemExit(f"No exercise study at {path}. Run python -m hearttwin.research.cohort first.")
        out.append(json.loads(path.read_text(encoding="utf-8"))["forecasts"][0]["simulation"]["response"])
    return out


def ask_again(pid: str, changed: dict[str, float]) -> dict[str, float]:
    """The diagnosis model's answer to changed measurements, from the fold that never saw this patient."""
    table = build_feature_table(SOURCE, regional_csv=WALLS)
    nested = json.loads((REPO / "reports" / "tables" / "m6_nested_cv.json").read_text(encoding="utf-8"))
    name = nested["best_model_name"]
    k = next(i for i, f in enumerate(load_splits()["folds"]) if pid in f["val"])
    train = table[table["pid"].isin(load_splits()["folds"][k]["train"])]
    model = _candidate_specs()[name][0].set_params(**nested["models"][name]["best_params_per_fold"][k])
    cols = list(FEATURE_COLUMNS)
    model.fit(train[cols].to_numpy(float), train["group"].astype(str).to_numpy())
    say = lambda row: _align_proba(  # noqa: E731
        model.predict_proba(np.array([[row[c] for c in cols]], float)), model.classes_
    )[0]
    before = table[table["pid"] == pid].iloc[0]
    saved = nested["per_patient_oof"][pid]["probabilities"]
    if any(abs(p - saved[c]) > 0.01 for c, p in zip(CLASSES, say(before), strict=True)):
        raise RuntimeError(f"The refitted diagnosis model does not repeat the saved answer for {pid}")
    return {c: round(float(p), 4) for c, p in zip(CLASSES, say({**before.to_dict(), **changed}), strict=True)}


def build_attack(
    t: Template, prep: Prepared, pid: str, out: Path, fitted: Fitted, heart: Heart, area: np.ndarray, info: dict
) -> dict[str, Any]:
    """The same heart with its front artery shut: the wall it feeds stops squeezing."""
    hurt = region(t, area, FRONT)
    X = fitted.X * (1 - LOST * hurt)[:, None]
    flow = solve_flow(t, to_page(fitted.P - heart.origin), to_page(X), to_page(fitted.DA))
    sick = Heart(
        fitted.P, X, fitted.DA, heart.beat, flow, heart.origin, heart.weak, hurt, healed=True, area=area, blocked=True
    )
    volume = {k: signed_volume_ml(fitted.P + X, t.cavity_faces(k.upper())) for k in ("lv", "rv")}
    m = info["measured"]
    story = simulate(m["lv_edv_ml"], m["lv_esv_ml"], volume["lv"], learned_response())
    table = build_feature_table(SOURCE, regional_csv=WALLS)
    row = table[table["pid"] == pid].iloc[0]
    wall = {s["id"]: s["thickening"] if s["thickening"] is not None else np.nan for s in info["wall"]}
    changed = after_attack({c: float(row[c]) for c in FEATURE_COLUMNS}, wall, volume)
    story["attack"]["ai"] = ask_again(pid, changed)
    story["attack"]["areas"] = sorted(FRONT)
    write_heart(prep, sick, out, f"{pid}-attack", {"checks": {"flow": flow.checks, "tight_ml": volume}, "card": info})
    return story


def write_index(out: Path) -> None:
    rows = []
    for path in sorted(out.glob("*.json")):
        if path.name in ("index.json", "scores.json") or path.stem.endswith(("-attack", "-cine")):
            continue
        info = json.loads(path.read_text(encoding="utf-8"))
        rows.append({"id": info["name"], "top": info["card"]["top"] if "card" in info else None})
    rows.sort(key=lambda r: (r["id"] != "example", r["id"]))
    (out / "index.json").write_text(json.dumps({"hearts": rows}), encoding="utf-8")


def write_scores(out: Path) -> None:
    """The project's own saved ML scores, for the dashboard. Copied, never recomputed."""
    tables = REPO / "reports" / "tables"
    with (tables / "m2_oof_seg.csv").open(encoding="utf-8") as f:
        rows = {r["pid"]: float(r["mean"]) for r in csv.DictReader(f)}
    nested = json.loads((tables / "m6_nested_cv.json").read_text(encoding="utf-8"))
    best = nested["models"][nested["best_model_name"]]
    ecg = json.loads((tables / "m12_ecg_test.json").read_text(encoding="utf-8"))
    control = next(r for r in ecg["auc"] if r["model"] == "control")
    per_label = {k: control[k]["auc"] for k in ("NORM", "MI", "STTC", "CD", "HYP")}
    scores = {
        "outlines": {"mean": float(np.mean(list(rows.values()))), "patients": len(rows), "each": rows},
        "diagnosis": {"model": nested["best_model_name"], "correct": best["correct"], "patients": best["n_patients"]},
        "ecg": {"macro_auc": float(np.mean(list(per_label.values()))), "mi_auc": per_label["MI"]},
    }
    (out / "scores.json").write_text(json.dumps(scores), encoding="utf-8")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--patients", default="", help="comma-separated ids, such as patient001,patient021")
    ap.add_argument("--example", action="store_true", help="also build the CT example heart")
    ap.add_argument("--template", type=Path, default=REPO / "outputs" / "real_heart_template")
    ap.add_argument("--out", type=Path, default=BUNDLES / "real_heart")
    args = ap.parse_args(argv)
    pids = [x.strip() for x in args.patients.split(",") if x.strip()]
    if not pids and not args.example:
        ap.error("nothing to build: pass --example or --patients")
    for pid in pids:
        refuse_test_patient(pid)
        load_bundle(pid)
    t = Template.load(args.template)
    prep = Prepared(t)
    for name in (["example"] if args.example else []) + pids:
        began = time.time()
        checks = build_example(t, prep, args.out) if name == "example" else build_patient(t, prep, name, args.out)
        print(f"[{name}] {time.time() - began:.0f} s {json.dumps(checks, default=float)}", flush=True)
        write_index(args.out)
    write_scores(args.out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
