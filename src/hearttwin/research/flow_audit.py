"""Independent numerical replay. Never alter a frozen prediction or score."""

import argparse
import json

import numpy as np

from .case import BUNDLES
from .flow import net_ml
from .forecast import digest
from .physiology import network, valve


def audit(simulation):
    import svzerod

    d = json.loads(network())
    d["simulation_parameters"].update(
        output_variable_based=True,
        number_of_cardiac_cycles=12,
        number_of_time_pts_per_cardiac_cycle=len(simulation["cycle_ml"]),
    )
    block = d["closed_loop_blocks"][0]
    block["cardiac_cycle_period"] = 60 / simulation["predicted_bpm"]
    block["parameters"]["Elv_s"] = simulation["elastance"]
    r = svzerod.simulate(d)

    def vector(key):
        return r.y[r.name == key].to_numpy()

    v = vector("V_LV:CLH")
    np.testing.assert_allclose(v * simulation["gain"], simulation["cycle_ml"], rtol=1e-7)
    t = r.time[r.name == "V_LV:CLH"].to_numpy()
    external = vector("flow:CLH:J_heart_outlet")
    venous = vector("flow:J_heart_inlet:CLH")
    lv = vector("P_LV:CLH")
    pa = vector("pressure:CLH:J_heart_outlet")
    qi = valve(vector("Q_LA:CLH"), vector("P_LA:CLH"), lv)
    qo = valve(vector("Q_LV:CLH"), lv, pa)
    residual = net_ml(t, qi - qo) - (v[-1] - v[0])
    outlet = net_ml(t, qi - external) - (v[-1] - v[0]) - block["parameters"]["Cpa"] * (pa[-1] - pa[0])
    if "raw_balance_ml" in simulation["qc"]:
        np.testing.assert_allclose(
            [residual, outlet], [simulation["qc"][k] for k in ("balance_ml", "outlet_balance_ml")], atol=1e-7
        )
    return dict(
        loop_net_ml=net_ml(t, venous - external),
        replay_valve_residual_ml=residual,
        replay_outlet_residual_ml=outlet,
        internal_lv_min_ml_s=float(min(vector("Q_LV:CLH"))),
        **simulation["qc"],
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--revision", action="store_true")
    root = BUNDLES / ("revision" if parser.parse_args().revision else "physiology")
    for exp in ("A", "B"):
        key = json.loads((root / (exp + ".json")).read_bytes())["key"]
        contents = (root / exp / (key + ".json")).read_bytes()
        if digest(contents) != key:
            raise ValueError("Modified cohort")
        results = {
            row["report"]["forecast_id"]: audit(row["forecast"]["simulation"]) for row in json.loads(contents)["rows"]
        }
        print(exp, {k: max(abs(item[k]) for item in results.values()) for k in next(iter(results.values()))})
        (root / exp / (key + "-qc.json")).write_text(json.dumps(results, allow_nan=False), encoding="utf8")
