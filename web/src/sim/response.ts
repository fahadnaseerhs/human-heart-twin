// The learned healthy response: how pulse and breathing follow speed. The only file that knows the layout of
// exercise/healthy.json; the equation is the one in src/hearttwin/sim/healthy.py (Task 7).
//   demand = clip((oxygen(kmh) - rest_need) / (peak_need - rest_need), 0, 1)
//   goal   = rest + (top - rest) * demand ^ bend
//   dy/dt  = (goal - y) / (rise_s if goal > y else fall_s), solved exactly over each step
import { LoadError } from "../data/load";
import type { HealthyModel } from "../data/types";
import { oxygenNeed, REST_ML_KG_MIN, RUN_FROM_KMH } from "./energy";
import type { Person } from "./types";

const FEATURES = ["age", "female", "height_cm", "weight_kg"];
const OUTPUTS = ["rest", "top", "bend", "rise_s", "fall_s"];

/** Matrix layers with tanh between them, then a clip. One layer is a plain linear model. */
interface Net {
  layers: { weights: number[][]; bias: number[] }[];
  low: number[];
  high: number[];
}

type Span = [low: number, high: number];

/** How far the tests reach for one sex. */
interface Reach {
  age: Span;
  heightCm: Span;
  weightKg: Span;
  maxKmh: number;
}

export interface Healthy {
  mean: number[];
  sd: number[];
  peakNeed: Net;
  bpm: Net;
  breathsMin: Net;
  peakSpreadBpm: number;
  /** Null for a sex with too few people to say. */
  reach: BySex<Reach | null>;
  /** The longest one running speed was held in the tests, seconds. */
  steadyRunningS: number;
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

function parseReach(v: unknown): Reach | null {
  if (v === null) return null;
  need(typeof v === "object");
  const raw = v as Record<string, unknown>;
  const span = (name: string) => {
    const [low, high] = numbers(raw[name], 2) as Span;
    need(low <= high);
    return [low, high] as Span;
  };
  need(Number.isFinite(raw.max_kmh));
  return { age: span("age"), heightCm: span("height_cm"), weightKg: span("weight_kg"), maxKmh: raw.max_kmh as number };
}

/** Checks the file's weights and range. Throws a LoadError, whose message can be shown on the page as it is. */
export function parseHealthy(file: HealthyModel): Healthy {
  const raw = (file ?? {}) as unknown as {
    features?: { order?: unknown; mean?: unknown; sd?: unknown };
    peak_need?: { net?: unknown };
    range?: { female?: unknown; male?: unknown; steady_running_s?: unknown };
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
  const steadyRunningS = raw.range?.steady_running_s;
  need(Number.isFinite(steadyRunningS));
  const healthy: Healthy = {
    mean: numbers(raw.features!.mean, FEATURES.length),
    sd,
    peakNeed: parseNet(raw.peak_need?.net, 1),
    bpm: signal("bpm"),
    breathsMin: signal("breaths_min"),
    peakSpreadBpm: spread,
    reach: { female: parseReach(raw.range!.female), male: parseReach(raw.range!.male) },
    steadyRunningS: steadyRunningS as number,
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

/** Effort from 0 (standing); above 1 is beyond this person's expected top speed. Body weight cancels. */
const rawDemand = (r: Responses, kmh: number) => (1000 * oxygenNeed(kmh, 1) - REST_ML_KG_MIN) / (r.peakNeed - REST_ML_KG_MIN);

export const healthyDemand = (r: Responses, kmh: number) => Math.min(Math.max(rawDemand(r, kmh), 0), 1);

/** The latest stretch of running at one speed, as the speeds held and for how long, oldest first. */
export type Held = readonly { kmh: number; s: number }[];

/** Speeds this close together count as one speed: a quarter of a km/h either way, as in healthy.py. */
const ONE_SPEED_KMH = 0.5;

/** Adds `dt` seconds at `kmh`, and drops the oldest part until what is left counts as one running speed. */
export function hold(held: Held, kmh: number, dt: number): Held {
  if (kmh < RUN_FROM_KMH) return held.length ? [] : held;
  const last = held.at(-1);
  if (last?.kmh === kmh) return [...held.slice(0, -1), { kmh, s: last.s + dt }];
  const next = [...held, { kmh, s: dt }];
  const from = next.findLastIndex((_, i) => {
    const speeds = next.slice(i).map((h) => h.kmh);
    return Math.max(...speeds) - Math.min(...speeds) > ONE_SPEED_KMH + 1e-9;
  });
  return next.slice(from + 1);
}

/** Why the healthy line is a guess here rather than something the tests show: plain sentences, none when it is not. */
export function outsideData(
  model: Healthy, body: BySex<Responses>, sex: Person["sex"], who: { age: number; heightCm: number; weightKg: number }, kmh: number, held: Held,
): string[] {
  const reasons: string[] = [];
  // With no sex given both lines are averaged, so either one being outside counts.
  const sexes = sex ? [sex] : (["female", "male"] as const);
  const many = { female: "women", male: "men" }, one = { female: "a woman", male: "a man" };
  const unknown = sexes.filter((x) => !model.reach[x]);
  if (unknown.length) reasons.push(`The data has too few ${unknown.map((x) => many[x]).join(" and too few ")} to say what it covers.`);
  const known = sexes.flatMap((x) => (model.reach[x] ? [{ name: many[x], reach: model.reach[x] }] : []));
  const check = (what: string, value: number, key: "age" | "heightCm" | "weightKg") => {
    const missed = known.filter(({ reach }) => value < reach[key][0] || value > reach[key][1]);
    if (missed.length)
      reasons.push(`${what} is outside the data (${missed.map(({ name, reach }) => `${reach[key][0]} to ${reach[key][1]} for ${name}`).join(", ")}).`);
  };
  check(`Age ${who.age}`, who.age, "age");
  check(`Height ${who.heightCm} cm`, who.heightCm, "heightCm");
  check(`Weight ${who.weightKg} kg`, who.weightKg, "weightKg");
  const speed = `${Math.round(kmh * 10) / 10} km/h`;
  const slower = known.filter(({ reach }) => kmh > reach.maxKmh);
  if (slower.length)
    reasons.push(`${speed} is faster than the tests cover (up to ${slower.map(({ name, reach }) => `${reach.maxKmh} for ${name}`).join(", ")}).`);
  const beyond = sexes.filter((x) => rawDemand(body[x], kmh) > 1);
  if (beyond.length) reasons.push(`${speed} is above the top speed expected for ${beyond.map((x) => one[x]).join(" or ")} of this age and build.`);
  if (held.reduce((sum, h) => sum + h.s, 0) > model.steadyRunningS)
    reasons.push(`This running speed has been held for longer than the tests cover (${model.steadyRunningS} s).`);
  return reasons;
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
