// The learned healthy response: how pulse and breathing follow speed. The only file that knows the layout of
// exercise/healthy.json; the equation is the one in src/hearttwin/sim/healthy.py (Task 7).
//   demand = clip((oxygen(kmh) - rest_need) / (peak_need - rest_need), 0, 1)
//   goal   = rest + (top - rest) * demand ^ bend
//   dy/dt  = (goal - y) / (rise_s if goal > y else fall_s), solved exactly over each step
import { LoadError } from "../data/load";
import type { HealthyModel } from "../data/types";
import { oxygenNeed, REST_ML_KG_MIN } from "./energy";
import type { Person } from "./types";

const FEATURES = ["age", "female", "height_cm", "weight_kg"];
const OUTPUTS = ["rest", "top", "bend", "rise_s", "fall_s"];

/** Matrix layers with tanh between them, then a clip. One layer is a plain linear model. */
interface Net {
  layers: { weights: number[][]; bias: number[] }[];
  low: number[];
  high: number[];
}

export interface Healthy {
  mean: number[];
  sd: number[];
  peakNeed: Net;
  bpm: Net;
  breathsMin: Net;
  peakSpreadBpm: number;
}

/** How one signal follows demand (0 standing, 1 this person's expected top speed). */
export interface Response {
  rest: number;
  top: number;
  bend: number;
  riseS: number;
  fallS: number;
}

export interface Responses {
  bpm: Response;
  breathsMin: Response;
  /** Oxygen need at the top speed this sort of person reaches, ml/kg/min. */
  peakNeed: number;
}

export type Pair = Record<"bpm" | "breathsMin", number>;
export type BySex<T> = Record<"female" | "male", T>;

function need(ok: unknown): asserts ok {
  if (!ok) throw new LoadError("The healthy comparison was not used. Its weights are missing or do not fit together.");
}

function numbers(v: unknown, length: number): number[] {
  need(Array.isArray(v) && v.length === length && v.every(Number.isFinite));
  return v as number[];
}

function parseNet(v: unknown, outputs: number): Net {
  const raw = v as Partial<Net> | undefined;
  need(Array.isArray(raw?.layers) && raw.layers.length > 0);
  let width = FEATURES.length;
  const layers = raw.layers.map((each: Partial<Net["layers"][number]> | null) => {
    const { weights, bias } = each ?? {};
    need(Array.isArray(weights) && weights.length > 0);
    const layer = { weights: weights.map((line) => numbers(line, width)), bias: numbers(bias, weights.length) };
    width = weights.length;
    return layer;
  });
  need(width === outputs);
  return { layers, low: numbers(raw.low, outputs), high: numbers(raw.high, outputs) };
}

/** Checks the file's weights. Throws a LoadError, whose message can be shown on the page as it is. */
export function parseHealthy(file: HealthyModel): Healthy {
  const raw = (file ?? {}) as unknown as {
    features?: { order?: unknown; mean?: unknown; sd?: unknown };
    peak_need?: { net?: unknown };
    signals?: Record<string, { outputs?: unknown; net?: unknown } | undefined>;
  };
  const same = (a: unknown, b: string[]) => Array.isArray(a) && a.join() === b.join();
  need(same(raw.features?.order, FEATURES));
  const signal = (name: string) => {
    need(same(raw.signals?.[name]?.outputs, OUTPUTS));
    return parseNet(raw.signals![name]!.net, OUTPUTS.length);
  };
  const sd = numbers(raw.features!.sd, FEATURES.length);
  need(sd.every((v) => v > 0));
  const spread = file.peak_spread_bpm;
  need(Number.isFinite(spread) && spread >= 0);
  const healthy: Healthy = {
    mean: numbers(raw.features!.mean, FEATURES.length),
    sd,
    peakNeed: parseNet(raw.peak_need?.net, 1),
    bpm: signal("bpm"),
    breathsMin: signal("breaths_min"),
    peakSpreadBpm: spread,
  };
  // The clips keep every later division and power safe, whatever body is typed.
  need(healthy.peakNeed.low[0]! > REST_ML_KG_MIN);
  for (const net of [healthy.bpm, healthy.breathsMin]) need(net.low.every((v) => v > 0));
  return healthy;
}

function run(net: Net, x: number[]): number[] {
  let v = x;
  net.layers.forEach(({ weights, bias }, i) => {
    const input = i ? v.map(Math.tanh) : v;
    v = weights.map((line, k) => line.reduce((sum, w, j) => sum + w * input[j]!, bias[k]!));
  });
  return v.map((y, k) => Math.min(Math.max(y, net.low[k]!), net.high[k]!));
}

/** Everything the equation needs for one body, for a woman and for a man. */
export function responses(model: Healthy, age: number, heightCm: number, weightKg: number): BySex<Responses> {
  const of = (female: number): Responses => {
    const x = [age, female, heightCm, weightKg].map((v, i) => (v - model.mean[i]!) / model.sd[i]!);
    const response = (net: Net): Response => {
      const [rest, top, bend, riseS, fallS] = run(net, x) as [number, number, number, number, number];
      return { rest, top, bend, riseS, fallS };
    };
    return { bpm: response(model.bpm), breathsMin: response(model.breathsMin), peakNeed: run(model.peakNeed, x)[0]! };
  };
  return { female: of(1), male: of(0) };
}

/** Effort from 0 (standing) to 1. Body weight cancels, so this works per kilogram. */
export function healthyDemand(r: Responses, kmh: number): number {
  const raw = (1000 * oxygenNeed(kmh, 1) - REST_ML_KG_MIN) / (r.peakNeed - REST_ML_KG_MIN);
  return Math.min(Math.max(raw, 0), 1);
}

export const responseGoal = (p: Response, demand: number) => p.rest + (p.top - p.rest) * demand ** p.bend;

/** Moves `y` towards `goal` for `dt` seconds: the exact solution, so the frame rate does not matter. */
export const ease = (y: number, goal: number, dt: number, riseS: number, fallS: number) =>
  goal + (y - goal) * Math.exp(-dt / (goal > y ? riseS : fallS));

export const respond = (p: Response, demand: number, y: number, dt: number) => ease(y, responseGoal(p, demand), dt, p.riseS, p.fallS);

/** The line to show: the given sex, or the average of both when none is given. */
export function averageOfSexes(v: BySex<Pair>, sex: Person["sex"]): Pair {
  if (sex) return { ...v[sex] };
  return { bpm: (v.female.bpm + v.male.bpm) / 2, breathsMin: (v.female.breathsMin + v.male.breathsMin) / 2 };
}
