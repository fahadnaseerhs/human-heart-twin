"""What the project's circulation model says each heart does at work, and after a heart attack.

Everything here is a simulation. The MRI gives the resting volumes only: ACDC has no pulse, blood
pressure, ECG or exercise scan. Pulse at rest (67) and pressure at rest (120/80) are assumed, so
only the *changes* come from the model.
"""

from __future__ import annotations

import json
from typing import Any

import numpy as np
from scipy.optimize import brentq

from hearttwin.research.physiology import network

REST_BPM, REST_UPPER, REST_LOWER = 67.0, 120.0, 80.0
ATTACK_BPM = 100.0  # typical, assumed
# Working muscle opens its vessels. Typical share of the resting resistance left, assumed.
RESISTANCE = (1.0, 0.62, 0.50)
HEALTHY_EF = 60.0  # below this, the volunteers' response is shrunk in proportion, assumed
FRONT = {1, 2, 7, 8, 13, 14}  # wall areas usually fed by the front artery (AHA 2002)
LOST = 0.95  # share of its movement that the starved wall loses


def run(bpm: float, elastance: float, resistance: float = 1.0, points: int = 121) -> dict[str, float]:
    """One settled beat of the closed circulation: raw volumes (mL) and aortic pressure (mmHg)."""
    import svzerod

    d = json.loads(network())
    d["simulation_parameters"].update(
        output_variable_based=True, number_of_cardiac_cycles=12, number_of_time_pts_per_cardiac_cycle=points
    )
    block = d["closed_loop_blocks"][0]
    block["parameters"]["Elv_s"] = float(elastance)
    block["cardiac_cycle_period"] = 60 / float(bpm)
    for k in ("Rp", "Rd"):
        d["boundary_conditions"][0]["bc_values"][k] *= resistance
    r = svzerod.simulate(d)
    v = r[r.name == "V_LV:CLH"].y.to_numpy()
    p = r[r.name == "pressure:CLH:J_heart_outlet"].y.to_numpy()
    if len(v) != points or not (np.isfinite(v).all() and np.isfinite(p).all()) or v.min() <= 0:
        raise ValueError("The circulation model did not settle")
    return {"full": v.max(), "tight": v.min(), "upper": p.max(), "lower": p.min(), "mean": p[:-1].mean()}


def match(bpm: float, left_over: float, resistance: float = 1.0) -> float:
    """Muscle strength that leaves this share of the blood behind after a squeeze."""
    miss = lambda e: (lambda r: r["tight"] / r["full"] - left_over)(run(bpm, e, resistance))  # noqa: E731
    lo, hi = 0.2, 14.0
    a, b = miss(lo), miss(hi)
    if a * b > 0:
        return lo if abs(a) < abs(b) else hi
    return float(brentq(miss, lo, hi, xtol=0.003))


def simulate(edv: float, esv: float, attack_esv: float, stages: list[dict[str, Any]]) -> dict[str, Any]:
    """Rest, two workloads and a heart attack. ``stages`` are the responses learned from volunteers."""
    strength = match(REST_BPM, esv / edv)
    rest = run(REST_BPM, strength)
    gain0 = edv / rest["full"]

    def row(bpm: float, r: dict[str, float], gain: float) -> dict[str, float]:
        mean = (REST_LOWER + (REST_UPPER - REST_LOWER) / 3) * r["mean"] / rest["mean"] * gain / gain0
        pulse = (REST_UPPER - REST_LOWER) * (r["upper"] - r["lower"]) / (rest["upper"] - rest["lower"]) * gain / gain0
        full, tight = gain * r["full"], gain * r["tight"]
        out = {
            "bpm": bpm,
            "full_ml": full,
            "left_ml": tight,
            "pumped_ml": full - tight,
            "ef_pct": 100 * (full - tight) / full,
            "litres_min": (full - tight) * bpm / 1000,
            "upper": mean + pulse * 2 / 3,
            "lower": mean - pulse / 3,
        }
        return {k: round(float(v), 2) for k, v in out.items()}

    # The volunteers were healthy. A weak heart has less in reserve for work.
    reserve = min(1.0, max(0.25, 100 * (edv - esv) / edv / HEALTHY_EF))
    work, bpm, e, gain = [row(REST_BPM, rest, gain0)], REST_BPM, strength, gain0
    for s, resistance in zip(stages, RESISTANCE[1:], strict=True):
        bpm, e, gain = bpm + s["bpm_step"], e * s["elastance_ratio"] ** reserve, gain * s["gain_ratio"] ** reserve
        work.append(row(bpm, run(bpm, e, resistance), gain))
    weak = run(ATTACK_BPM, match(ATTACK_BPM, attack_esv / edv))
    return {"reserve": round(reserve, 2), "work": work, "attack": row(ATTACK_BPM, weak, edv / weak["full"])}


def after_attack(row: dict[str, float], thickening: dict[int, float], tight: dict[str, float]) -> dict[str, float]:
    """The patient's 18 saved measurements, changed only where the attack changes them."""
    out, bsa = dict(row), row["bsa_m2"]
    wall = {k: v * (1 - LOST) if k in FRONT else v for k, v in thickening.items()}
    values = np.array([v for v in wall.values() if np.isfinite(v)])
    out["lv_esvi"] = tight["lv"] / bsa
    out["lv_ef_pct"] = 100 * (1 - tight["lv"] / (row["lv_edvi"] * bsa))
    out["rv_esvi"] = tight["rv"] / bsa
    out["rv_ef_pct"] = 100 * (1 - tight["rv"] / (row["rv_edvi"] * bsa))
    out["thickening_mean"], out["thickening_min"] = float(values.mean()), float(values.min())
    out["thickening_std"] = float(values.std())
    return out
