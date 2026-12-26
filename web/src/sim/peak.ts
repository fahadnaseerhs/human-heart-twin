// Predicted peak pulse and its spread, from one of two published equations.
// A copy of src/hearttwin/sim/peak.py, where both papers are cited; keep the two the same.
// The weak-heart equation comes from heart-failure outpatients on beta-blockers.

export const WEAK_EF_PCT = 40;
const MECKI_SPREAD_BPM = 17.5;
const TANAKA_SPREAD_BPM = 9.1; // measured on the Malaga treadmill tests

export interface Peak {
  /** Beats a minute. */
  centre: number;
  /** Beats a minute either side: MECKI standard error, or the spread of the Tanaka equation on the treadmill tests. */
  spread: number;
  source: "MECKI 2022" | "Tanaka 2001";
}

/** Predicted peak pulse. `anaemia` only enters the weak-heart equation. */
export function peakBpm(age: number, restBpm: number, efPct: number, anaemia = false): Peak {
  if (![age, restBpm, efPct].every((x) => Number.isFinite(x) && x >= 0))
    throw new RangeError(`age, resting pulse and EF must be finite and 0 or more, got ${age}, ${restBpm}, ${efPct}`);
  if (efPct <= WEAK_EF_PCT) {
    const centre = 109 - 0.5 * age + 0.5 * restBpm + 0.2 * efPct - (anaemia ? 5 : 0);
    return { centre, spread: MECKI_SPREAD_BPM, source: "MECKI 2022" };
  }
  return { centre: 208 - 0.7 * age, spread: TANAKA_SPREAD_BPM, source: "Tanaka 2001" };
}
