// Whether the healthy line is being asked about something its data never held. The file says how far its data reach.
import type { HealthyModel } from "../data/types";
import { oxygenNeed, REST_ML_KG_MIN, RUN_FROM_KMH } from "../sim/energy";
import { parseHealthy, responses } from "../sim/response";
import type { Person } from "../sim/types";

export interface Asked {
  age: number;
  sex: Person["sex"];
  heightCm: number;
  weightKg: number;
  /** The healthy person's speed, and how long it has been held. */
  kmh: number;
  steadyS: number;
}

type Limits = Record<"age" | "height_cm" | "weight_kg", [number, number]> & { max_kmh: number };
type Range = Partial<Record<"female" | "male", Limits | null>> & { steady_running_s?: number };

/** Null when the file does not say how far its data reach. A sex with too few people in the data has no limits: outside. */
export function outsideLearnedRange(file: HealthyModel, a: Asked): boolean | null {
  const range = file.range as Range | undefined;
  if (!range || typeof range !== "object" || !Number.isFinite(range.steady_running_s)) return null;
  if (a.kmh >= RUN_FROM_KMH && a.steadyS > range.steady_running_s!) return true;
  const body = responses(parseHealthy(file), a.age, a.heightCm, a.weightKg);
  const need = 1000 * oxygenNeed(a.kmh, 1) - REST_ML_KG_MIN;
  // Sex not given: the line averages both, so it is outside as soon as one of them is.
  return (a.sex ? [a.sex] : (["female", "male"] as const)).some((sex) => {
    const limits = range[sex];
    if (!limits) return true;
    const out = (v: number, [low, high]: [number, number]) => !(v >= low && v <= high);
    return out(a.age, limits.age) || out(a.heightCm, limits.height_cm) || out(a.weightKg, limits.weight_kg) ||
      !(a.kmh <= limits.max_kmh) || need > body[sex].peakNeed - REST_ML_KG_MIN;
  });
}
