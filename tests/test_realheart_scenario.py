"""Exercise and heart attack numbers for the dashboard's simulated heart."""

import numpy as np
import pytest

from hearttwin.realheart import scenario
from hearttwin.realheart.scenario import FRONT, LOST, after_attack

STAGES = [
    {"bpm_step": 40.0, "elastance_ratio": 1.7, "gain_ratio": 1.3},
    {"bpm_step": 25.0, "elastance_ratio": 1.5, "gain_ratio": 1.0},
]


@pytest.fixture
def pretend_circulation(monkeypatch):
    """A stand-in for the solver: stronger muscle leaves less behind; pressure is flow times resistance."""

    def run(bpm, elastance, resistance=1.0, points=121):
        full, tight = 80.0, 80.0 / (1 + elastance / 2)
        mean = (full - tight) * bpm * resistance / 40
        return {"full": full, "tight": tight, "upper": mean * 1.3, "lower": mean * 0.85, "mean": mean}

    monkeypatch.setattr(scenario, "run", run)


def test_rest_repeats_the_scan_and_the_assumed_pressure(pretend_circulation):
    rest = scenario.simulate(140.0, 50.0, 90.0, STAGES)["work"][0]
    assert rest["full_ml"] == pytest.approx(140, abs=0.1)
    assert rest["left_ml"] == pytest.approx(50, abs=0.2)
    assert (rest["upper"], rest["lower"], rest["bpm"]) == (120, 80, 67)


def test_exercise_pumps_more_and_a_weak_heart_gains_less(pretend_circulation):
    strong, weak = scenario.simulate(140.0, 50.0, 90.0, STAGES), scenario.simulate(290.0, 225.0, 255.0, STAGES)
    gain = lambda s: s["work"][2]["pumped_ml"] / s["work"][0]["pumped_ml"]  # noqa: E731
    flow = [w["litres_min"] for w in strong["work"]]
    assert flow == sorted(flow)
    assert strong["reserve"] == 1 and weak["reserve"] < 0.5
    assert gain(weak) < gain(strong)


def test_attack_keeps_the_full_size_and_pumps_less(pretend_circulation):
    s = scenario.simulate(140.0, 50.0, 90.0, STAGES)
    a, rest = s["attack"], s["work"][0]
    assert a["full_ml"] == pytest.approx(140, abs=0.1) and a["left_ml"] == pytest.approx(90, abs=0.3)
    assert a["pumped_ml"] < rest["pumped_ml"] and a["upper"] < rest["upper"]


def test_attack_changes_only_what_an_attack_changes():
    keep = {"lvmi": 60.0, "wt_ed_mean": 8.0, "height_cm": 170.0, "bsa_m2": 2.0, "lv_edvi": 70.0, "rv_edvi": 80.0}
    row = {**keep, "lv_esvi": 25.0, "lv_ef_pct": 64.0, "rv_esvi": 30.0, "rv_ef_pct": 60.0}
    out = after_attack(row, {k: 40.0 for k in range(1, 17)}, {"lv": 90.0, "rv": 62.0})
    assert {k: out[k] for k in keep} == keep
    assert out["lv_esvi"] == 45 and out["lv_ef_pct"] == pytest.approx(100 * (1 - 90 / 140))
    assert out["thickening_min"] == pytest.approx(40 * (1 - LOST))
    assert out["thickening_mean"] == pytest.approx(40 * (1 - LOST * len(FRONT) / 16))


def test_real_solver_agrees_with_the_scan():
    pytest.importorskip("svzerod")
    try:
        scenario.network()
    except FileNotFoundError:
        pytest.skip("The reference network is not downloaded")
    e = scenario.match(67.0, 0.4)
    r = scenario.run(67.0, e)
    assert r["tight"] / r["full"] == pytest.approx(0.4, abs=0.002)
    assert np.isfinite(r["mean"]) and r["lower"] < r["mean"] < r["upper"]
