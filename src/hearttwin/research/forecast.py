"""Forecast with whitelisted inputs only. The observation reader lives in verify.py."""

from __future__ import annotations

import hashlib
import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated, Literal

from pydantic import Field, model_validator

from .case import UNITS, Record, Volumes

Id = Annotated[str, Field(pattern=r"^[a-zA-Z0-9_-]{1,64}$")]


class Session(Record):
    participant: Id
    session: Id
    protocol: Id
    posture: Id
    activity: Id
    chamber: Literal["LV", "RV"]
    workload_unit: Literal["W", "stage"]


class Reading(Record):
    identity: Session
    stage: Literal["rest", "first", "second"]
    workload: float = Field(ge=0)
    source: str = Field(min_length=1)
    acquisition_time: str | None = None
    origin: Literal["image-derived", "measured"]
    volumes: Volumes
    quality: tuple[str, ...] = ()


class Trend(Record):
    """Frozen development-only mean change per unit of workload."""

    participants: tuple[Id, ...] = Field(min_length=1)
    source: str = Field(min_length=1)
    protocol_fields: dict[str, str]
    edv_slope: float
    esv_slope: float


class Plan(Record):
    experiment: Literal["A", "B"]
    rest: Reading
    first: Reading | None = None
    target: Literal["first", "second"]
    workload: float = Field(gt=0)
    trend: Trend | None = None

    @model_validator(mode="after")
    def check_cutoff(self):
        if self.rest.stage != "rest" or self.rest.workload != 0:
            raise ValueError("Rest must be an unloaded baseline")
        if self.rest.identity.workload_unit == "stage":
            if self.workload != (1 if self.target == "first" else 2) or (self.first and self.first.workload != 1):
                raise ValueError("Ordinal workload must agree with acquisition stage")
        if self.trend and self.rest.identity.participant in self.trend.participants:
            raise ValueError("Development participant cannot evaluate its own trend")
        if self.trend and protocol(self.rest.identity) != self.trend.protocol_fields:
            raise ValueError("Development protocol mismatch")
        if self.experiment == "A":
            if self.first is not None:
                raise ValueError("A accepts rest only")
        elif (
            self.first is None
            or self.first.identity != self.rest.identity
            or self.first.stage != "first"
            or self.target != "second"
            or not 0 < self.first.workload < self.workload
        ):
            raise ValueError("B needs matched rest and first before second")
        return self


def fit_trend(pairs: list[tuple[Reading, Reading]], source: str) -> Trend:
    if not pairs:
        raise ValueError("No development pairs")
    slopes = {}
    for base, first in pairs:
        pid = base.identity.participant
        if (
            base.identity != first.identity
            or base.stage != "rest"
            or base.workload != 0
            or first.stage != "first"
            or first.workload <= 0
            or pid in slopes
            or protocol(base.identity) != protocol(pairs[0][0].identity)
        ):
            raise ValueError("Expected independent, matched development pairs")
        slopes[pid] = tuple(
            (getattr(first.volumes, k) - getattr(base.volumes, k)) / first.workload for k in ("edv_ml", "esv_ml")
        )
    return Trend(
        participants=tuple(slopes),
        protocol_fields=protocol(pairs[0][0].identity),
        source=source,
        edv_slope=sum(v[0] for v in slopes.values()) / len(slopes),
        esv_slope=sum(v[1] for v in slopes.values()) / len(slopes),
    )


def protocol(session):
    return session.model_dump(exclude={"participant", "session"})


def predict(plan: Plan) -> dict:
    base = plan.rest.volumes
    models = {"unchanged-rest": base.metrics()}
    slopes = {}
    unavailable = {}
    if plan.trend:
        slopes["development-mean"] = (plan.trend.edv_slope, plan.trend.esv_slope)
    else:
        unavailable["development-mean"] = "No independent development trend"
    if plan.first:
        first = plan.first.volumes
        slopes["calibrated-linear"] = (
            (first.edv_ml - base.edv_ml) / plan.first.workload,
            (first.esv_ml - base.esv_ml) / plan.first.workload,
        )
    for name, (ed, es) in slopes.items():
        try:
            models[name] = Volumes(
                edv_ml=base.edv_ml + ed * plan.workload, esv_ml=base.esv_ml + es * plan.workload
            ).metrics()
        except ValueError:
            unavailable[name] = "Extrapolation produced invalid volumes"
    return {
        "models": models,
        "slopes": slopes,
        "unavailable": unavailable,
        "origin": "predicted",
        "validation": "unvalidated",
        "uncertainty": None,
        "cutoff": "first" if plan.first else "rest",
        "units": UNITS,
        "model_version": "volume-baselines-1",
        "config_version": "plan-1",
        "plan": plan.model_dump(mode="json"),
    }


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def freeze(plan: Plan, root: Path) -> Path:
    return save_forecast(predict(plan), root)


def save_forecast(result: dict, root: Path) -> Path:
    result = dict(result)
    result["frozen_at"] = datetime.now(UTC).isoformat()
    data = json.dumps(result, sort_keys=True, allow_nan=False).encode()
    folder = root / digest(data)
    folder.mkdir(parents=True, exist_ok=False)
    path = folder / "forecast.json"
    path.write_bytes(data)
    return path
