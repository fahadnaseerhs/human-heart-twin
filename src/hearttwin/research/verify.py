"""The first evaluation label read happens only after checking the frozen bytes."""

import json
from pathlib import Path

from .forecast import Plan, Reading, digest


def verify(path: Path, observation: Path, *, replay: bool = False) -> dict:
    data = path.read_bytes()
    if path.name != "forecast.json" or path.parent.name != digest(data):
        raise ValueError("Forecast missing or modified")
    result = json.loads(data)
    plan = Plan.model_validate(result["plan"])
    target = Reading.model_validate_json(observation.read_bytes())
    if target.identity != plan.rest.identity or target.stage != plan.target or target.workload != plan.workload:
        raise ValueError("Participant, session, protocol, chamber, stage or workload mismatch")
    observed = target.volumes.metrics()
    errors: dict[str, dict[str, dict[str, float | None]]] = {}
    for name, metrics in result["models"].items():
        errors[name] = {}
        for k, y in observed.items():
            value = metrics[k]
            delta = None if y is None or value is None else value - y
            errors[name][k] = {"signed": delta, "absolute": None if delta is None else abs(delta)}
    report = {
        "forecast_id": path.parent.name,
        "observation": target.model_dump(mode="json"),
        "observed": observed,
        "errors": errors,
        "units": result["units"],
    }
    dest = path.parent / "verification.json"
    if replay and dest.exists():
        if json.loads(dest.read_bytes()) != report:
            raise ValueError("Existing verification mismatch")
        return report
    with dest.open("x", encoding="utf8") as out:
        json.dump(report, out, allow_nan=False)
    return report
