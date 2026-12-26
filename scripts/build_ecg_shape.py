"""The average heartbeat on an ECG, at rest and while a balloon blocks one artery.

Reads the STAFF III database (PhysioNet, Open Data Commons Attribution Licence): 12-lead ECGs recorded while a balloon
was inflated in one of the coronary arteries of people having an angioplasty. From it, this writes one average beat and
the change each artery makes to it, for `web/src/sim/ecgShape.ts`. No single patient's ECG is kept: every number is a
median over patients. Run with the data in C:/data/staffiii (see docs/LIVE_HEART.md).
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import wfdb
from wfdb.processing import xqrs_detect

DATA = Path("C:/data/staffiii")
OUT = Path(__file__).resolve().parents[1] / "web/src/sim/ecgShape.ts"
FS = 1000
BEFORE, AFTER = 300, 500  # ms of the beat kept around the tall wave
POINTS = 160  # the written shape, from -300 to +500 ms
LEADS = ["V1", "V2", "V3", "V4", "V5", "V6", "I", "II", "III"]
# The three leads a 12-lead machine works out from the other two, not recorded here. aVR looks at the heart from the
# right shoulder, where a blockage of the left main artery shows itself.
DERIVED = {"aVR": lambda i, ii: -(i + ii) / 2, "aVL": lambda i, ii: i - ii / 2, "aVF": lambda i, ii: ii - i / 2}
ALL_LEADS = LEADS + list(DERIVED)


def beats(signal: np.ndarray, lead: int) -> np.ndarray:
    """Every beat of this lead, lined up on its tall wave, with the flat part before the beat set to zero."""
    r = xqrs_detect(signal[:, LEADS.index("II")], fs=FS, verbose=False)
    out = []
    for at in r:
        if at < BEFORE + 50 or at + AFTER >= len(signal):
            continue
        one = signal[at - BEFORE : at + AFTER, lead]
        flat = one[BEFORE - 120 : BEFORE - 60]  # between the two waves, where the line should rest
        if np.isnan(one).any() or np.ptp(flat) > 0.15:
            continue
        out.append(one - np.median(flat))
    return np.array(out)


def median_beat(signal: np.ndarray, lead: int) -> np.ndarray | None:
    all_of_them = beats(signal, lead)
    return np.median(all_of_them, axis=0) if len(all_of_them) >= 20 else None


def part(record: str, start_s: float, stop_s: float) -> np.ndarray:
    r = wfdb.rdrecord(str(DATA / "data" / record), sampfrom=int(start_s * FS), sampto=int(stop_s * FS))
    sig = np.asarray(r.p_signal, dtype=float)
    i, ii = sig[:, LEADS.index("I")], sig[:, LEADS.index("II")]
    return np.column_stack([sig] + [f(i, ii) for f in DERIVED.values()])


def pulse(record: str, start_s: float, stop_s: float) -> float:
    r = xqrs_detect(part(record, start_s, stop_s)[:, LEADS.index("II")], fs=FS, verbose=False)
    return float(60 * FS / np.median(np.diff(r))) if len(r) > 5 else float("nan")


def main() -> None:
    picked = json.loads((DATA / "pick.json").read_text())
    rest: list[np.ndarray] = []
    shift: dict[str, list[np.ndarray]] = {}
    beat_s: list[float] = []
    people: dict[str, set[int]] = {}
    for p in picked:
        d0, d1, _ = p["d"]
        base, shut = p["base"][-1], p["rec"]
        try:
            calm = part(base, max(0, _length(base) - 70), _length(base) - 5)
            late = part(shut, d0 + d1 - 70, d0 + d1 - 5)  # the last minute of the inflation
        except Exception as e:  # a file that is shorter than its table says
            print("skipped", shut, e)
            continue
        beat_s.append(60 / pulse(base, max(0, _length(base) - 70), _length(base) - 5))
        for lead in range(len(ALL_LEADS)):
            a, b = median_beat(calm, lead), median_beat(late, lead)
            if a is None or b is None:
                continue
            if lead == LEADS.index("II"):
                rest.append(a)
            shift.setdefault(f"{p['group']}:{ALL_LEADS[lead]}", []).append(b - a)
            people.setdefault(p["group"], set()).add(p["pid"])
    _write(rest, shift, people, beat_s, picked)


def _length(record: str) -> float:
    return wfdb.rdheader(str(DATA / "data" / record)).sig_len / FS


def _write(rest, shift, people, beat_s, picked) -> None:
    shape = np.median(np.array(rest), axis=0)
    shape = np.interp(np.linspace(0, len(shape) - 1, POINTS), np.arange(len(shape)), shape)
    # For each artery, the lead whose line moves most where the beat has just ended.
    j60 = BEFORE + 80
    best = {}
    for group in ("LAD", "RCA", "LCX", "LM"):
        lifts = {
            lead: np.median([x[j60] for x in shift[f"{group}:{lead}"]])
            for lead in ALL_LEADS
            if f"{group}:{lead}" in shift
        }
        print(group, {k: round(v, 3) for k, v in lifts.items()})
        # The lead that rises most: a blocked artery lifts the line, and the mirror dip in other leads is its shadow.
        rises = max(lifts.values()) > 0
        lead = max(lifts, key=lambda k: lifts[k]) if rises else min(lifts, key=lambda k: lifts[k])
        rows = np.array(shift[f"{group}:{lead}"])
        change = np.median(rows, axis=0)
        change = np.interp(np.linspace(0, len(change) - 1, POINTS), np.arange(len(change)), change)
        at60 = [x[j60] for x in rows]
        best[group] = dict(
            lead=lead,
            lift=float(lifts[lead]),
            people=len(people[group]),
            n=len(rows),
            spread=float(np.percentile(at60, 75) - np.percentile(at60, 25)),
            change=[round(float(x), 4) for x in change],
        )
    whom = len(set().union(*people.values()))
    text = f'''// The average heartbeat on an ECG, and what each artery does to it.
// Written by scripts/build_ecg_shape.py; do not edit.
//
// From the STAFF III database (PhysioNet, Open Data Commons Attribution Licence v1.0): 12-lead ECGs recorded while a
// balloon blocked one coronary artery during an angioplasty. Every number here is a median over {whom} people, so
// no one person's ECG is kept. Not these patients: ACDC has no ECG.
export const ECG_SOURCE = "STAFF III, {len(picked)} balloon inflations in {whom} people";
/** The beat runs from 300 ms before the tall wave to 500 ms after it, in mV. */
export const ECG_FROM_MS = -{BEFORE};
export const ECG_TO_MS = {AFTER};
/** The resting beat, lead II, median of {len(rest)} people. */
export const ECG_REST: readonly number[] = {json.dumps([round(float(x), 4) for x in shape])};
/** The length of the beat these were measured at. */
export const ECG_REST_S = {round(float(np.nanmedian(beat_s)), 3)};
/**
 * What a shut artery adds, in mV, measured on the last minute of the inflation. `lead` is the lead that moves most, and
 * `lift` is how far it has moved 80 ms after the tall wave, where doctors read it.
 */
type Change = {{ lead: string; lift: number; people: number; spread: number; change: readonly number[] }};
export const ECG_SHUT: Record<"front" | "right" | "side" | "main", Change> = {{
'''
    for key, group in (("front", "LAD"), ("right", "RCA"), ("side", "LCX"), ("main", "LM")):
        b = best[group]
        head = f'  {key}: {{ lead: "{b["lead"]}", lift: {b["lift"]:.4f}, '
        text += (head + f'people: {b["people"]}, spread: {b["spread"]:.4f},\n'
                 f'    change: {json.dumps(b["change"])} }},\n')
    text += "};\n"
    OUT.write_text(text, encoding="utf8", newline="\n")
    for g, b in best.items():
        print(g, b["lead"], "lift", round(b["lift"], 3), "mV, people", b["people"], "spread", round(b["spread"], 3))
    print("rest beat", round(float(np.nanmedian(beat_s)), 3), "s from", len(rest), "people ->", OUT)


if __name__ == "__main__":
    main()
