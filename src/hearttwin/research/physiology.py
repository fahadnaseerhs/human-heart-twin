"""Reduced LV response from an earlier MRI. No target reader or participant file access."""

import json
from functools import lru_cache
from importlib.metadata import version
from statistics import median

import numpy as np
from scipy.optimize import brentq

from .case import ROOT, Record, Volumes
from .flow import SHA, net_ml
from .forecast import Plan, Reading, digest, predict, protocol


class Fit(Record):
    bpm: float
    elastance: float
    gain: float
    boundary: bool
    residual_pp: float


class Response(Record):
    participants: tuple[str, ...]
    start: str
    target: str
    fields: dict[str, str]
    bpm_step: float
    elastance_ratio: float
    gain_ratio: float
    ed_step: float
    es_step: float
    boundary_fits: int


@lru_cache(maxsize=1)
def network():
    data = (ROOT / "outputs" / "closedLoopHeart_singleVessel.json").read_bytes()
    if version("svzerod") != "3.2" or digest(data) != SHA:
        raise ValueError("Expected svzerod 3.2 and pinned reference network")
    return data


def valve(q, upstream, downstream):
    """Match ClosedLoopHeartPulmonary::get_valve_positions for each sampled state."""
    return np.where((upstream <= downstream) & (q <= 0), 0.0, q)


def cycle(bpm: float, elastance: float, points: int = 121):
    import svzerod

    if not (0 < bpm < 250 and 0 < elastance < 100):
        raise ValueError("Unsupported simulation parameters")
    d = json.loads(network())
    d["simulation_parameters"].update(
        output_variable_based=True, number_of_cardiac_cycles=12, number_of_time_pts_per_cardiac_cycle=points
    )
    block = d["closed_loop_blocks"][0]
    block["parameters"]["Elv_s"] = float(elastance)
    block["cardiac_cycle_period"] = 60 / float(bpm)
    r = svzerod.simulate(d)
    lv = r[r.name == "V_LV:CLH"]
    v, t = lv.y.to_numpy(), lv.time.to_numpy()

    def signal(name):
        rows = r[r.name == name]
        if not np.array_equal(t, rows.time.to_numpy()) or not np.isfinite(rows.y).all():
            raise ValueError("Misaligned or invalid solver signals")
        return rows.y.to_numpy()

    qin = signal("Q_LA:CLH")
    qout = signal("Q_LV:CLH")
    if (
        len(v) != points
        or not np.isclose(t[-1] - t[0], 60 / bpm)
        or not np.isfinite([v, t, qin, qout]).all()
        or min(v) <= 0
    ):
        raise ValueError("Invalid simulated cycle")
    closure = v[-1] - v[0]
    pla, plv, pa = signal("P_LA:CLH"), signal("P_LV:CLH"), signal("pressure:CLH:J_heart_outlet")
    mitral = valve(qin, pla, plv)
    aortic = valve(qout, plv, pa)
    # The solver's outlet follows an aortic compliance. Include its storage change.
    stored = block["parameters"]["Cpa"] * (pa[-1] - pa[0])
    return v, dict(
        closure_ml=float(closure),
        raw_balance_ml=float(net_ml(t, qin - qout) - closure),
        balance_ml=float(net_ml(t, mitral - aortic) - closure),
        outlet_balance_ml=float(net_ml(t, mitral - signal("flow:CLH:J_heart_outlet")) - closure - stored),
    )


@lru_cache(maxsize=128)
def fit(vol: Volumes) -> Fit:
    bpm = vol.hr_bpm
    if bpm is None:
        raise ValueError("MRI timing required")
    cache = {}

    def residual(e):
        if e not in cache:
            cache[e] = cycle(bpm, e)[0]
        v = cache[e]
        return float(vol.esv_ml / vol.edv_ml - min(v) / max(v))

    lo, hi = 0.35, 12.0
    boundary = residual(lo) * residual(hi) > 0
    e = min((lo, hi), key=lambda k: abs(residual(k))) if boundary else brentq(residual, lo, hi, xtol=0.001)
    return Fit(bpm=bpm, elastance=e, gain=vol.edv_ml / max(cache[e]), boundary=boundary, residual_pp=residual(e) * 100)


def learn(pairs: list[tuple[Reading, Reading]]) -> Response:
    if not pairs:
        raise ValueError("Missing development transitions")
    start, end = pairs[0]
    ids = [x.identity.participant for x, y in pairs]
    fields = protocol(start.identity)
    if (
        len(set(ids)) != len(ids)
        or (start.stage, end.stage) not in [("rest", "first"), ("first", "second")]
        or fields["workload_unit"] != "stage"
        or fields["chamber"] != "LV"
        or any(
            x.identity != y.identity
            or protocol(x.identity) != fields
            or (x.stage, y.stage) != (start.stage, end.stage)
            or (x.workload, y.workload) != ((0, 1) if start.stage == "rest" else (1, 2))
            for x, y in pairs
        )
    ):
        raise ValueError("Expected unique matched development LV transitions")
    fits = [(fit(x.volumes), fit(y.volumes)) for x, y in pairs]
    return Response(
        participants=tuple(ids),
        fields=fields,
        start=start.stage,
        target=end.stage,
        bpm_step=median(y.bpm - x.bpm for x, y in fits),
        elastance_ratio=median(y.elastance / x.elastance for x, y in fits),
        gain_ratio=median(y.gain / x.gain for x, y in fits),
        ed_step=float(np.mean([y.volumes.edv_ml - x.volumes.edv_ml for x, y in pairs])),
        es_step=float(np.mean([y.volumes.esv_ml - x.volumes.esv_ml for x, y in pairs])),
        boundary_fits=sum(int(x.boundary) + int(y.boundary) for x, y in fits),
    )


def simulate(plan: Plan, response: Response) -> dict:
    last = plan.first or plan.rest
    if (
        last.identity.participant in response.participants
        or response.fields != protocol(last.identity)
        or (last.stage, plan.target) != (response.start, response.target)
        or last.identity.chamber != "LV"
        or last.identity.workload_unit != "stage"
    ):
        raise ValueError("Incompatible or overlapping development cohort")
    result = predict(plan)
    models = result["models"]
    if plan.first:
        a = plan.first.volumes
        models["unchanged-first"] = a.metrics()
        models["stage-mean"] = Volumes(edv_ml=a.edv_ml + response.ed_step, esv_ml=a.esv_ml + response.es_step).metrics()
    fits = {r.stage: fit(r.volumes) for r in (plan.rest, plan.first) if r is not None}
    anchor = fits[last.stage]
    bpm = anchor.bpm + response.bpm_step
    e = anchor.elastance * response.elastance_ratio
    gain = anchor.gain * response.gain_ratio
    coarse, _ = cycle(bpm, e)
    v, qc = cycle(bpm, e, 241)
    qc["refinement_ml"] = float(gain * max(abs(max(coarse) - max(v)), abs(min(coarse) - min(v))))
    scaled = gain * v
    models["personalized-0d"] = Volumes(edv_ml=max(scaled), esv_ml=min(scaled)).metrics()
    # No measured forward flow. Do not compare resting output with a simulated volume swing.
    for row in models.values():
        row["co"] = None
    result["simulation"] = dict(
        version="lv-response-1",
        solver="svzerod 3.2",
        network_sha256=SHA,
        response=response.model_dump(),
        fits={k: f.model_dump() for k, f in fits.items()},
        predicted_bpm=bpm,
        elastance=e,
        gain=gain,
        cycle_ml=scaled.tolist(),
        qc=qc,
    )
    return result


def revised(plan: Plan, response: Response) -> dict:
    """Shrink the simulated extrema towards the paired stage-change forecast."""
    result = simulate(plan, response)
    s = result["simulation"]
    models = result["models"]
    models["original-0d"] = models.pop("personalized-0d")
    latest = (plan.first or plan.rest).volumes
    anchor = Volumes(edv_ml=latest.edv_ml + response.ed_step, esv_ml=latest.esv_ml + response.es_step)
    v, checks = cycle(s["predicted_bpm"], s["elastance"], 481)
    if max(abs(checks[k]) for k in ("balance_ml", "outlet_balance_ml", "closure_ml")) > 0.1:
        raise ValueError("Failed numerical conservation check")
    raw = s["gain"] * v
    weight = 0.25
    adjusted = Volumes(
        edv_ml=(1 - weight) * anchor.edv_ml + weight * max(raw), esv_ml=(1 - weight) * anchor.esv_ml + weight * min(raw)
    )
    models["personalized-0d"] = adjusted.metrics()
    checks["refinement_ml"] = float(max(abs(max(raw) - max(s["cycle_ml"])), abs(min(raw) - min(s["cycle_ml"]))))
    s.update(
        version="lv-response-2",
        original_qc=s["qc"],
        qc=checks,
        solver_weight=weight,
        original_cycle_ml=s["cycle_ml"],
        cycle_ml=raw.tolist(),
        estimated_cycle_ml=(
            adjusted.esv_ml + np.ptp([adjusted.edv_ml, adjusted.esv_ml]) * (raw - min(raw)) / np.ptp(raw)
        ).tolist(),
    )
    return result
