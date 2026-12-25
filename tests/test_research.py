"""Synthetic formula and leakage tests. No participant data or network needed."""

import json

import numpy as np
import pytest

from hearttwin.ecg.preprocess import to_common
from hearttwin.metrics.volumes import validate_spacing
from hearttwin.research import exercise
from hearttwin.research.case import Volumes, build_case
from hearttwin.research.flow import net_ml, section_flow
from hearttwin.research.forecast import Plan, Reading, Session, fit_trend, freeze, predict
from hearttwin.research.verify import verify


def reading(stage="rest", pid="fixture", ed=150, es=60, **kwargs):
    identity = Session(
        participant=pid,
        session="s1",
        protocol="erg",
        posture="supine",
        activity="cycling",
        chamber="LV",
        workload_unit="W",
    )
    return Reading(
        identity=identity,
        stage=stage,
        workload={"rest": 0, "first": 30, "second": 60}[stage],
        source="synthetic",
        origin="image-derived",
        volumes=Volumes(edv_ml=ed, esv_ml=es, **kwargs),
    )


def test_function():
    m = reading(hr_bpm=80, rate_source="synthetic").volumes.metrics()
    assert m == dict(edv=150, esv=60, sv=90, ef=60, co=7.2)
    assert reading().volumes.metrics() == {**m, "co": None}
    assert reading(es=150).volumes.metrics()["sv"] == 0
    for bad in [dict(ed=0), dict(es=155), dict(hr_bpm=80), dict(ed=float("inf"))]:
        with pytest.raises(ValueError):
            reading(**bad)
    with pytest.raises(ValueError):
        validate_spacing((0, 1, 1))
    with pytest.raises(ValueError):
        build_case("patient101")
    with pytest.raises(ValueError, match="12"):
        to_common(np.zeros((4096, 1)), 400)


def test_freeze_then_reveal(tmp_path, monkeypatch):
    obs = tmp_path / "hidden.json"
    obs.write_text(reading("second").model_dump_json())
    plan = Plan(experiment="A", rest=reading(), target="second", workload=60)
    with monkeypatch.context() as m:

        def forbidden(*args, **kwargs):
            raise AssertionError("Forecast read a file")

        m.setattr(type(obs), "read_bytes", forbidden)
        m.setattr(type(obs), "read_text", forbidden)
        path = freeze(plan, tmp_path)
    before = path.read_bytes()
    obs.write_text(reading("second", ed=155).model_dump_json())
    report = verify(path, obs)
    assert path.read_bytes() == before
    e = report["errors"]["unchanged-rest"]
    assert e["edv"] == dict(signed=-5, absolute=5)
    assert e["esv"]["signed"] == 0 and e["co"]["signed"] is None
    with pytest.raises(FileExistsError):
        verify(path, obs)
    path.write_bytes(before + b" ")
    with pytest.raises(ValueError, match="modified"):
        verify(path, obs)


@pytest.mark.parametrize(
    "field", ["participant", "session", "protocol", "chamber", "posture", "workload_unit", "stage", "workload"]
)
def test_join(tmp_path, field):
    path = freeze(Plan(experiment="A", rest=reading(), target="second", workload=60), tmp_path)
    d = reading("second").model_dump()
    if field in d:
        d[field] = 55 if field == "workload" else "first"
    else:
        d["identity"][field] = {"chamber": "RV", "workload_unit": "stage"}.get(field, "other")
    obs = tmp_path / "obs.json"
    obs.write_text(json.dumps(d))
    with pytest.raises(ValueError, match="mismatch"):
        verify(path, obs)
    assert not (path.parent / "verification.json").exists()


def test_separate_plans():
    trend = fit_trend([(reading(pid="dev"), reading("first", pid="dev", ed=151))], "development")
    args = dict(rest=reading(), target="second", workload=60, trend=trend)
    a = Plan(experiment="A", **args)
    assert predict(a)["models"]["development-mean"]["edv"] == 152
    b = Plan(experiment="B", first=reading("first", ed=154), **args)
    assert predict(b)["models"]["calibrated-linear"]["edv"] == 158
    assert predict(b)["models"]["unchanged-rest"]["edv"] == 150
    for extra in [
        dict(first=reading("first")),
        dict(observed=reading("second")),
        dict(exercise_hr=80),
        dict(rest=reading(pid="dev")),
    ]:
        with pytest.raises(ValueError):
            Plan(experiment="A", **(args | extra))
    for first in [None, reading("second"), reading("first", "other")]:
        with pytest.raises(ValueError):
            Plan(experiment="B", first=first, **args)


def test_flow():
    v = np.array([[[2, 0, 0]], [[-1, 0, 0]], [[0, 0, 0]]])
    q = section_flow(v, [1, 0, 0], [2])
    assert list(q) == [4, -2, 0]
    assert net_ml([0, 1, 1.5], q) == 0.5
    assert net_ml([0, 1, 1.5], section_flow(v, [-1, 0, 0], [2])) == -0.5
    with pytest.raises(ValueError):
        net_ml([0, 0, 1], q)
    with pytest.raises(ValueError):
        section_flow(v, [1, 1, 0], [2])


def test_polygon_units_and_phase_selection():
    text = """Field_of_view=256x256 mm
Image_resolution=160x160
Slicethickness=6 mm
Slicegap=0.6 mm
[XYCONTOUR]
1 5 0 1
4
0 0
10 0
10 10
0 10
[XYCONTOUR]
1 2 0 1
3
0 0
10 0
10 10
"""
    areas, outlines, dz = exercise.lv_areas(text)
    assert dz == 6.6
    expected = [256, 128]
    assert exercise.indexed(areas, outlines, "ED\n1 5\nES\n1 2")[0] == expected
    assert list(exercise.alternating(areas, outlines)[0]) == expected
    with pytest.raises(ValueError):
        exercise.indexed(areas, outlines, "ED\n1 5\nES\n1 7")
    with pytest.raises(ValueError):
        exercise.lv_areas(text.replace("6 mm\nSlicegap", "0 mm\nSlicegap"))


@pytest.mark.parametrize("experiment,target", [("A", "first"), ("B", "second")])
def test_pilot_reads_target_only_after_freeze(tmp_path, monkeypatch, experiment, target):
    def read(folder, pid, stage, kind):
        if pid == exercise.PILOT and stage == target:
            assert list(tmp_path.glob("studies/*/forecast.json"))
        item = reading(stage, pid)
        return item.model_copy(
            update={
                "workload": list(exercise.STAGES).index(stage),
                "identity": item.identity.model_copy(update={"workload_unit": "stage"}),
            }
        )

    monkeypatch.setattr(exercise, "BUNDLES", tmp_path)
    monkeypatch.setattr(exercise, "acquisition", read)
    path = exercise.pilot(tmp_path, experiment)
    assert (path.parent / "verification.json").is_file()


def test_optional_reference(tmp_path):
    from hearttwin.research.case import ROOT
    from hearttwin.research.flow import reference

    pytest.importorskip("svzerod")
    example = ROOT / "outputs/closedLoopHeart_singleVessel.json"
    if not example.exists():
        pytest.skip("Run reference-flow to cache the upstream test network")
    result = reference(example)
    assert result["spatial_field"] is None
    assert result["sections"]["in"]["net_ml"] == pytest.approx(49.11158, abs=0.001)
    assert result["sections"]["out"]["net_ml"] == pytest.approx(result["sections"]["in"]["net_ml"])
    bad = tmp_path / "bad.json"
    bad.write_text("{}")
    with pytest.raises(ValueError):
        reference(bad)
