"""Exercise cohort safeguards with synthetic fixtures and an optional native solver smoke test."""

import json

import numpy as np
import pytest

from hearttwin.research import physiology as model
from hearttwin.research.case import ROOT, Volumes
from hearttwin.research.cohort import DEV, EVAL, persist, rate, summary
from hearttwin.research.forecast import Plan, Reading, Session
from hearttwin.research.verify import verify


def reading(pid, stage, bpm):
    return Reading(
        identity=Session(
            participant=pid,
            session="s1",
            protocol="rt",
            posture="supine",
            activity="ergometer",
            chamber="LV",
            workload_unit="stage",
        ),
        stage=stage,
        workload=("rest", "first", "second").index(stage),
        source="fixture",
        origin="image-derived",
        volumes=Volumes(edv_ml=125, esv_ml=50, hr_bpm=bpm, rate_source="synthetic"),
    )


def test_timing_with_independent_slice_clocks():
    areas = {
        (z, frame + offset): area
        for z, offset in [(0, 0), (1, 3)]
        for frame, area in [(0, 1), (10, 4), (20, 1), (30, 5)]
    }
    assert rate(areas, set(areas)) == pytest.approx(60 / (20 * 0.03328))
    with pytest.raises(ValueError, match="Insufficient"):
        rate({(0, 1): 10}, {(0, 1)})
    with pytest.raises(ValueError, match="timing"):
        model.fit(Volumes(edv_ml=125, esv_ml=50))
    assert set(DEV).isdisjoint(EVAL) and "vol09" not in DEV + EVAL


def test_no_target_input_and_paired_scoring(tmp_path, monkeypatch):
    def fixture_cycle(bpm, elastance, points=121):
        return np.array([100.0, 100.0 / (1 + elastance), 100.0]), {}

    monkeypatch.setattr(model, "cycle", fixture_cycle)
    model.fit.cache_clear()
    pair = reading("dev", "rest", 65), reading("dev", "first", 105)
    response = model.learn([pair])
    with pytest.raises(ValueError, match="unique"):
        model.learn([pair, pair])
    with pytest.raises(ValueError, match="unique"):
        model.learn([(pair[0], reading("other", "first", 100))])
    with pytest.raises(ValueError, match="overlapping"):
        model.simulate(Plan(experiment="A", rest=pair[0], target="first", workload=1), response)
    plan = Plan(experiment="A", rest=reading("held", "rest", 70), target="first", workload=1)
    observation = tmp_path / "target.json"
    observation.write_text("hidden")
    with monkeypatch.context() as m:

        def forbidden(*args, **kwargs):
            raise AssertionError("Forecast opened a file")

        m.setattr(type(observation), "read_bytes", forbidden)
        m.setattr(type(observation), "read_text", forbidden)
        forecast = model.simulate(plan, response)
    path = persist(forecast, tmp_path)
    assert persist(forecast, tmp_path) == path
    assert forecast["simulation"]["predicted_bpm"] == 110
    assert forecast["models"]["personalized-0d"]["co"] is None
    observation.write_text(reading("held", "first", 127).model_dump_json())
    before = path.read_bytes()
    report = verify(path, observation)
    assert report == verify(path, observation, replay=True)
    observation.write_text(reading("held", "first", 135).model_dump_json())
    with pytest.raises(ValueError, match="mismatch"):
        verify(path, observation, replay=True)
    assert path.read_bytes() == before
    result = summary([dict(forecast=json.loads(before), report=report)])
    assert result["edv"]["unchanged-rest"]["interval"] == [0, 0]
    model.fit.cache_clear()


def test_native_cycle():
    pytest.importorskip("svzerod")
    if not (ROOT / "outputs" / "closedLoopHeart_singleVessel.json").exists():
        pytest.skip("No optional reference network")
    v, coarse = model.cycle(65, 3, 241)
    assert len(v) == 241 and 0 < min(v) < max(v)
    assert abs(coarse["closure_ml"]) < 0.1
    v, qc = model.cycle(65, 3, 481)
    assert len(v) == 481 and 0 < min(v) < max(v)
    assert abs(qc["balance_ml"]) < abs(coarse["balance_ml"])
    assert abs(qc["closure_ml"]) < 0.1
    assert abs(qc["balance_ml"]) < 0.1
    assert abs(qc["outlet_balance_ml"]) < 0.1


def test_valve_gating_uses_both_pressure_and_flow():
    actual = model.valve(
        np.array([-1000.0, -1.0, 2.0, -1.0]), np.array([1.0, 5.0, 1.0, 1.0]), np.array([2.0, 3.0, 2.0, 1.0])
    )
    np.testing.assert_array_equal(actual, [0.0, -1.0, 2.0, 0.0])


def test_revised_forecast_uses_only_earlier_volumes(monkeypatch):
    def fake_cycle(bpm, elastance, points=121):
        return np.array([100.0, 100.0 / (1 + elastance), 100.0]), dict(
            closure_ml=0.0, balance_ml=0.0, outlet_balance_ml=0.0
        )

    monkeypatch.setattr(model, "cycle", fake_cycle)
    model.fit.cache_clear()
    pair = reading("dev", "rest", 65), reading("dev", "first", 105)
    response = model.learn([pair]).model_copy(update={"ed_step": 4.0, "es_step": -4.0})
    plan = Plan(experiment="A", rest=reading("held", "rest", 70), target="first", workload=1)
    f = model.revised(plan, response)
    v = f["models"]["personalized-0d"]
    assert v["edv"] == pytest.approx(128)
    assert v["esv"] == pytest.approx(47, abs=0.01)
    assert v["sv"] == pytest.approx(v["edv"] - v["esv"])
    assert max(f["simulation"]["estimated_cycle_ml"]) == pytest.approx(v["edv"])
    model.fit.cache_clear()
