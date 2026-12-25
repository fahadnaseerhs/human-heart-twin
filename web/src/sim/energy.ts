// Speed and body weight to oxygen need on flat ground (ACSM metabolic equations).
// A copy of src/hearttwin/sim/energy.py, where the source is cited; keep the two the same.
// Walking up to 6 km/h and running from 8 km/h; the per-metre cost is blended linearly between
// them, which is this project's choice. Population estimates, not a measurement of the patient.

export const REST_ML_KG_MIN = 3.5;
const WALK_PER_M_MIN = 0.1;
const RUN_PER_M_MIN = 0.2;
export const WALK_UP_TO_KMH = 6;
export const RUN_FROM_KMH = 8;

/** Oxygen need in L/min for walking or running on flat ground. */
export function oxygenNeed(kmh: number, weightKg: number): number {
  if (!(Number.isFinite(kmh) && kmh >= 0)) throw new RangeError(`speed must be a finite number of km/h, 0 or more, got ${kmh}`);
  if (!(Number.isFinite(weightKg) && weightKg > 0)) throw new RangeError(`weight must be a finite number of kg above 0, got ${weightKg}`);
  const runShare = Math.min(Math.max((kmh - WALK_UP_TO_KMH) / (RUN_FROM_KMH - WALK_UP_TO_KMH), 0), 1);
  const perMetre = WALK_PER_M_MIN + runShare * (RUN_PER_M_MIN - WALK_PER_M_MIN);
  return ((REST_ML_KG_MIN + (perMetre * kmh * 1000) / 60) * weightKg) / 1000;
}
