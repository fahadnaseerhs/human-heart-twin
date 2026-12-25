"""Independent reference simulation only. No case or exercise file access."""

from __future__ import annotations

import json
from importlib.metadata import version
from pathlib import Path
from urllib.request import urlopen

import numpy as np
from scipy.integrate import trapezoid

from .forecast import digest

REV = "b56efa185d65eef4659aeb8b5ebd1966c9ef3ddc"
EXAMPLE = (
    f"https://raw.githubusercontent.com/SimVascular/svZeroDSolver/{REV}/tests/cases/closedLoopHeart_singleVessel.json"
)
SHA = "e27fd68d97c0721b6e94a0637fe4854a5958b74673b071a271d8c94da25225f1"


def section_flow(velocity_cm_s, normal, area_cm2):
    """T x N x 3 velocity samples and N physical quadrature weights."""
    v, n, a = map(np.asarray, (velocity_cm_s, normal, area_cm2))
    if (
        v.ndim != 3
        or v.shape[2] != 3
        or a.shape != (v.shape[1],)
        or not a.size
        or n.shape != (3,)
        or not np.isclose(np.linalg.norm(n), 1)
        or not np.all(a > 0)
        or not np.isfinite(a).all()
        or not np.isfinite(v).all()
    ):
        raise ValueError("Invalid oriented section")
    return (v @ n) @ a


def net_ml(time_s, flow_ml_s):
    t, q = map(np.asarray, (time_s, flow_ml_s))
    if t.ndim != 1 or len(t) < 2 or t.shape != q.shape or not np.isfinite([t, q]).all() or np.any(np.diff(t) <= 0):
        raise ValueError("Expected aligned finite samples with increasing seconds")
    return float(trapezoid(q, t))


def reference(path: Path):
    import svzerod

    if version("svzerod") != "3.2":
        raise ValueError("Install the pinned flow extra")
    if not path.exists():
        with urlopen(EXAMPLE, timeout=20) as response:
            data = response.read()
    else:
        data = path.read_bytes()
    if digest(data) != SHA:
        raise ValueError("Expected the pinned upstream network")
    if not path.exists():
        path.write_bytes(data)
    network = json.loads(data)
    result = svzerod.simulate(network)
    if set(result.name) != {"branch0_seg0"} or not np.allclose(result.flow_in, result.flow_out, atol=1e-6):
        raise ValueError("Unexpected branch or unbalanced flow")
    t = result.time.to_numpy()
    if not np.isclose(t[-1] - t[0], network["closed_loop_blocks"][0]["cardiac_cycle_period"]):
        raise ValueError("Expected one complete cycle")
    return {
        "source": EXAMPLE,
        "origin": "simulated",
        "validation": "reference only",
        "model_version": "svzerod 3.2",
        "period_s": t[-1] - t[0],
        "time_s": t.tolist(),
        "spatial_field": None,
        "sections": {
            end: {
                "flow_ml_s": result["flow_" + end].tolist(),
                "pressure_mmhg": result["pressure_" + end].tolist(),
                "net_ml": net_ml(t, result["flow_" + end]),
            }
            for end in ("in", "out")
        },
    }
