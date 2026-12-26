import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { bundlesFolder } from "../../scripts/bundle-files.mjs";
import type { ExerciseTable, HealthyModel, Story } from "../../src/data/types";
import { LoadError } from "../../src/data/load";
import { ASSUMPTIONS, DEFAULT_PERSON, PULSE_CHANGE_PER_S, STARVED_S } from "../../src/sim/assumptions";
import { oxygenNeed } from "../../src/sim/energy";
import { peakBpm } from "../../src/sim/peak";
import { averageOfSexes, healthyDemand, parseHealthy, respond, responses } from "../../src/sim/response";
import { createSession, panel, snapshot, step, type Input, type Session } from "../../src/sim/session";
import type { Person, Snapshot } from "../../src/sim/types";

const madeUp = (name: string): unknown =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../fixtures/made-up/${name}`, import.meta.url)), "utf8"));

const person: Person = { age: 55, restBpm: 67, sex: null };
const row = (o2: number, bpm: number, pumped: number, breaths: number) => ({
  o2_l_min: o2, bpm, full_ml: 200, left_ml: 200 - pumped, pumped_ml: pumped, ef_pct: pumped / 2, litres_min: (bpm * pumped) / 1000,
  upper: 100 + bpm / 4, lower: 70 + bpm / 10, breaths_min: breaths, air_l_min: breaths / 2,
});
// Made up: a weak heart whose pulse passes the published centre (119.6 for this person) at the top of its table.
const table: ExerciseTable = {
  version: 1, pid: "patient001", engine: "made-up", height_cm: 170, weight_kg: 70, ef_pct: 23.06,
  fit: { full_error_pct: 1, ef_error_points: 1 }, covers_o2_l_min: [0.3, 1.5],
  rows: [row(0.3, 67, 60, 14), row(0.9, 100, 70, 22), row(1.5, 135, 72, 34)],
};
const attack: Story["attack"] = {
  bpm: 100, full_ml: 200, left_ml: 170, pumped_ml: 30, ef_pct: 15, litres_min: 3, upper: 105, lower: 75, ai: {}, areas: [],
};
const healthy = parseHealthy(madeUp("exercise/healthy-response.json") as HealthyModel);
const model = { exercise: table, attack, healthy, efPct: 23.06 };
const start = (over: Partial<typeof model> | { healthy: null } | { exercise: null } = {}) =>
  createSession({ ...model, ...over }, person);

/** Runs at 60 frames a second and returns the last session; `each` sees every frame. */
function run(s: Session, seconds: number, input: Partial<Input>, each?: (now: Snapshot, before: Snapshot) => void): Session {
  if (!each) return settle(s, seconds, input);
  const full: Input = { mode: "rest", kmh: 0, person, ...input };
  for (let i = 0; i < Math.round(seconds * 60); i++) {
    const before = snapshot(s);
    s = step(s, 1 / 60, full);
    each?.(snapshot(s), before);
  }
  return s;
}

/** The same without watching the frames: 10 longer steps a second. */
function settle(s: Session, seconds: number, input: Partial<Input>): Session {
  for (let i = 0; i < Math.round(seconds * 10); i++) s = step(s, 0.1, { mode: "rest", kmh: 0, person, ...input });
  return s;
}

describe("energy and peak match the Python values", () => {
  it.each([[0, 70, 0.245], [5, 95, 1.124], [10, 70, 2.578], [6, 100, 1.35], [7, 100, 2.1], [8, 100, 3.0167]])(
    "%d km/h at %d kg needs %d L/min", (kmh, kg, litres) => expect(Math.abs(oxygenNeed(kmh, kg) - litres)).toBeLessThan(0.002));
  it("never drops as speed rises", () => {
    for (let v = 1; v <= 140; v++) expect(oxygenNeed(v / 10, 80)).toBeGreaterThan(oxygenNeed((v - 1) / 10, 80));
  });
  it.each([[-0.1, 70], [NaN, 70], [Infinity, 70], [5, -70], [5, 0], [5, NaN], [5, Infinity]])(
    "refuses %d km/h at %d kg", (kmh, kg) => expect(() => oxygenNeed(kmh, kg)).toThrow(RangeError));
  it("uses the weak-heart equation up to an EF of 40", () => {
    const weak = peakBpm(55, 67, 23.06);
    expect(weak.centre).toBeCloseTo(119.612, 3);
    expect(weak).toMatchObject({ spread: 17.5, source: "MECKI 2022" });
    expect(peakBpm(55, 67, 40).source).toBe("MECKI 2022");
    expect(peakBpm(55, 67, 23, true).centre).toBeCloseTo(peakBpm(55, 67, 23).centre - 5);
  });
  it("uses the healthy equation above it", () => {
    expect(peakBpm(55, 67, 63)).toEqual({ centre: 169.5, spread: 9.1, source: "Tanaka 2001" });
    expect(peakBpm(55, 67, 40.1).source).toBe("Tanaka 2001");
    expect(peakBpm(55, 67, 63, true)).toEqual(peakBpm(55, 67, 63));
  });
  it.each([[-1, 67, 30], [55, -1, 30], [55, 67, -1], [NaN, 67, 30], [55, 67, NaN]])(
    "refuses age %d, pulse %d, EF %d", (age, rest, ef) => expect(() => peakBpm(age, rest, ef)).toThrow(RangeError));
});

interface Case extends Record<"bpm" | "breaths_min", number[]> {
  age: number; sex: Person["sex"]; height_cm: number; weight_kg: number; every_s: number; profile: { kmh: number; seconds: number }[];
}
/** Largest gap in either signal between this code and the file's Python results. */
function largestGap(file: HealthyModel): number {
  const model = parseHealthy(file);
  const cases = file.reference_cases as Case[];
  expect(cases).toHaveLength(20);
  let worst = 0;
  for (const c of cases) {
    const each = responses(model, c.age, c.height_cm, c.weight_kg);
    let now = { female: { bpm: each.female.bpm.rest, breathsMin: each.female.breathsMin.rest },
      male: { bpm: each.male.bpm.rest, breathsMin: each.male.breathsMin.rest } };
    const seconds = c.profile.flatMap((p) => Array<number>(p.seconds).fill(p.kmh));
    expect(c.bpm).toHaveLength(seconds.length / c.every_s);
    seconds.forEach((kmh, i) => {
      const next = (sex: "female" | "male") => {
        const d = healthyDemand(each[sex], kmh);
        return { bpm: respond(each[sex].bpm, d, now[sex].bpm, 1), breathsMin: respond(each[sex].breathsMin, d, now[sex].breathsMin, 1) };
      };
      now = { female: next("female"), male: next("male") };
      if ((i + 1) % c.every_s) return;
      const k = (i + 1) / c.every_s - 1;
      const shown = averageOfSexes(now, c.sex);
      worst = Math.max(worst, Math.abs(shown.bpm - c.bpm[k]!), Math.abs(shown.breathsMin - c.breaths_min[k]!));
    });
  }
  return worst;
}

describe("healthy response", () => {
  it("matches Python within 0.1 on 20 made-up cases", () => {
    expect(largestGap(madeUp("exercise/healthy-response.json") as HealthyModel)).toBeLessThan(0.1);
  });
  const real = `${bundlesFolder()}/exercise/healthy.json`;
  it.skipIf(!existsSync(real))("healthy response matches Python within 0.1 on the built healthy.json (skipped when not built)", () => {
    expect(largestGap(JSON.parse(readFileSync(real, "utf8")) as HealthyModel)).toBeLessThan(0.1);
  });
  it("refuses a file without usable weights", () => {
    expect(() => parseHealthy(madeUp("exercise/healthy.json") as HealthyModel)).toThrow(/healthy/i);
    const broken = structuredClone(madeUp("exercise/healthy-response.json")) as { signals: { bpm: { net: { layers: { bias: number[] }[] } } } };
    broken.signals.bpm.net.layers[0]!.bias.pop();
    expect(() => parseHealthy(broken as unknown as HealthyModel)).toThrow(/healthy/i);
  });
  it.each<[string, (f: Record<string, unknown>) => unknown]>([
    ["nothing", () => null],
    ["an empty layer", (f) => ((f.peak_need = { net: { layers: [null], low: [20], high: [90] } }), f)],
    ["a layer of text", (f) => ((f.peak_need = { net: { layers: ["x"], low: [20], high: [90] } }), f)],
    ["empty parts", (f) => ({ ...f, features: null, signals: null })],
    ["no range", (f) => ({ ...f, range: undefined })],
    ["half a range", (f) => ({ ...f, range: { ...(f.range as object), male: { age: [20] } } })],
    ["no spread", (f) => ({ ...f, peak_spread_bpm: null })],
  ])("a file with %s gives a plain sentence, not a programming error", (_, spoil) => {
    const file = spoil(structuredClone(madeUp("exercise/healthy-response.json")) as Record<string, unknown>);
    expect(() => parseHealthy(file as HealthyModel)).toThrow(LoadError);
  });
  it("the session's healthy line follows the same equation, frame by frame", () => {
    const s = run(start(), 90, { mode: "exercise", kmh: 9 });
    const each = responses(healthy, 55, 170, 70);
    const at = (sex: "female" | "male") => respond(each[sex].bpm, healthyDemand(each[sex], 9), each[sex].bpm.rest, 90);
    expect(snapshot(s).healthy!.bpm).toBeCloseTo((at("female") + at("male")) / 2, 6);
  });
});

describe("exercise", () => {
  it("starts at the simulated rest with the typed resting pulse", () => {
    const now = snapshot(createSession(model, { ...person, restBpm: 80 }));
    expect(now.patient).toMatchObject({ bpm: 80, breathsMin: 14, airLMin: 7, litresMin: 4.8, efPct: 30 });
    expect(now).toMatchObject({ t: 0, mode: "rest", stage: "steady", limit: null });
  });

  it("the pulse never changes faster than its limit, up or down, however far it has to go", () => {
    // The attack pulls the pulse to 100 with a 4 s time constant: from 220 or 40 that is 15 to 30 a second without the limit.
    const steep = { ...table, rows: [row(0.3, 40, 60, 14), row(1.5, 250, 72, 34)] };
    const slow = { ...person, restBpm: 40 };
    const watch = (from: Session, seconds: number, input: Partial<Input>) => {
      const changes: number[] = [];
      const end = run(from, seconds, { person: slow, ...input }, (now, before) => {
        changes.push((now.patient!.bpm - before.patient!.bpm) * 60);
        expect(now.patient!.bpm).toBeGreaterThanOrEqual(30);
        expect(now.patient!.bpm).toBeLessThanOrEqual(220);
      });
      return { end, up: Math.max(...changes), down: Math.min(...changes) };
    };
    const rest = createSession({ ...model, exercise: steep }, slow);
    expect(watch(rest, 10, { mode: "attack" }).up).toBeCloseTo(PULSE_CHANGE_PER_S, 6);
    const fast = watch(rest, 240, { mode: "exercise", kmh: 14 });
    expect(snapshot(fast.end).patient!.bpm).toBeGreaterThan(215);
    expect(watch(fast.end, 10, { mode: "attack" }).down).toBeCloseTo(-PULSE_CHANGE_PER_S, 6);
  });

  it("reads the table by oxygen need between its rows", () => {
    const s = run(start(), 900, { mode: "exercise", kmh: 4 }); // 0.7117 L/min at 70 kg
    const u = (oxygenNeed(4, 70) - 0.3) / 0.6;
    expect(snapshot(s).patient!.bpm).toBeCloseTo(67 + 33 * u, 1);
    expect(snapshot(s).patient!.litresMin).toBeCloseTo(((67 + 33 * u) * (60 + 10 * u)) / 1000, 2);
    expect(snapshot(s).limit).toBeNull();
  });

  it("speed above the table holds the last row and sets limit \"range\"", () => {
    const at = (kmh: number) => snapshot(run(start(), 900, { mode: "exercise", kmh }));
    const { patient, limit } = at(14);
    expect(limit).toBe("range");
    expect(patient!.bpm).toBeCloseTo(135, 1);
    expect(patient!.litresMin).toBeCloseTo(9.72, 2);
    expect(patient!.breathsMin).toBeCloseTo(34, 1);
    expect(at(10).patient).toEqual(patient);
  });

  it("a pulse at or above the peak centre sets limit \"peak\"", () => {
    const kmh = 7; // 1.47 L/min: inside the table, goal 133 beats a minute against a centre of 119.6
    const limits = new Set<string>();
    run(start(), 600, { mode: "exercise", kmh }, (now) => {
      limits.add(String(now.limit));
      expect(now.limit).toBe(now.patient!.bpm >= 119.612 ? "peak" : null);
    });
    expect(limits).toEqual(new Set(["null", "peak"]));
  });

  it("the peak limit is for exercise and the recovery after it, not for a heart attack", () => {
    // An old, weak heart: its published centre lies under the attack pulse of 100.
    const old: Person = { age: 90, restBpm: 40, sex: null };
    const weak = createSession({ ...model, efPct: 15 }, old);
    const go = (s: Session, seconds: number, mode: Input["mode"]) => settle(s, seconds, { mode, kmh: 7, person: old });
    const ran = go(weak, 300, "exercise");
    expect(snapshot(ran).limit).toBe("peak");
    expect(snapshot(go(ran, 1, "rest")).limit).toBe("peak");
    expect(snapshot(go(ran, 300, "rest")).limit).toBeNull();
    const attacked = go(ran, 60, "attack");
    expect(snapshot(attacked).patient!.bpm).toBeGreaterThan(panel(attacked).peak.centre);
    for (const s of [attacked, go(attacked, 1, "rest"), go(ran, 1, "worst")]) expect(snapshot(s).limit).toBeNull();
  });

  it("a typed resting pulse shifts rest and fades out at the top of the table", () => {
    const typed = { ...person, restBpm: 87 };
    const end = (kmh: number, who: Person) => snapshot(run(createSession(model, who), 1200, { mode: "exercise", kmh, person: who })).patient!.bpm;
    expect(end(0, typed) - end(0, person)).toBeCloseTo(20, 2);
    expect(end(4, typed) - end(4, person)).toBeCloseTo(20 * (1 - (end(4, person) - 67) / (135 - 67)), 1);
    expect(end(14, typed)).toBeCloseTo(end(14, person), 1);
  });

  // The engine rests near 79 beats a minute and the page starts at 67, so every patient is shifted by default.
  const engineRest: ExerciseTable = { ...table, rows: [row(0.3, 79, 60, 14), row(0.9, 105, 70, 22), row(1.5, 135, 72, 34)] };

  it("a simulated rest of 79 with the default 67 keeps the volume per beat, so flow follows the pulse", () => {
    const s = start({ exercise: engineRest });
    expect(snapshot(s).patient).toMatchObject({ bpm: 67, efPct: 30, litresMin: expect.closeTo(4.02, 9) as number });
    expect(snapshot(run(s, 900, { mode: "exercise", kmh: 14 })).patient).toMatchObject({
      bpm: expect.closeTo(135, 2) as number, litresMin: expect.closeTo(9.72, 2) as number,
    });
  });

  it("flow is pulse times volume per beat at every moment, moving or not", () => {
    let s = start({ exercise: engineRest });
    const check = () => expect(snapshot(s).patient!.litresMin).toBeCloseTo((s.patient!.bpm * s.patient!.pumpedMl) / 1000, 9);
    const inputs: Partial<Input>[] = [
      { mode: "exercise", kmh: 6 }, { mode: "exercise", kmh: 6, person: { ...person, restBpm: 110 } }, { mode: "rest" },
      { mode: "exercise", kmh: 12 }, { mode: "attack" }, { mode: "worst" },
    ];
    for (const input of inputs) for (let i = 0; i < 10; i++) { s = settle(s, 1, input); check(); }
    // Volume per beat lies between the simulated ones, and is not worked backwards from the shown flow.
    const mid = settle(start({ exercise: engineRest }), 45, { mode: "exercise", kmh: 14 }).patient!;
    expect(mid.pumpedMl).toBeGreaterThan(60);
    expect(mid.pumpedMl).toBeLessThan(72);
  });

  it("a typed pulse above the table's top never falls as speed rises", () => {
    const low = { ...table, rows: [row(0.3, 70, 60, 14), row(0.9, 80, 70, 22), row(1.5, 95, 72, 34)] };
    const typed = { ...person, restBpm: 110 };
    const settled = (kmh: number) => snapshot(settle(createSession({ ...model, exercise: low }, typed), 900, { mode: "exercise", kmh, person: typed })).patient!;
    expect(settled(0)).toMatchObject({ bpm: 110, litresMin: expect.closeTo(6.6, 9) as number });
    let last = 110;
    for (const kmh of [1, 2, 4, 6, 7, 10, 14]) {
      const { bpm } = settled(kmh);
      expect(bpm).toBeGreaterThanOrEqual(last - 1e-6);
      last = bpm;
    }
    expect(last).toBeCloseTo(110, 6);
    expect(settled(14).litresMin).toBeCloseTo((110 * 72) / 1000, 3);
  });

  /** Settled pulse for each speed from 0 to 14 km/h in steps of 0.5. */
  const settledBySpeed = (pulses: number[], restBpm: number, seconds = 500) => {
    const o2 = (i: number) => 0.3 + (1.2 * i) / (pulses.length - 1);
    const shaped = { ...table, rows: pulses.map((bpm, i) => row(o2(i), bpm, 60, 14)) };
    const who = { ...person, restBpm };
    const first = createSession({ ...model, exercise: shaped, healthy: null }, who);
    // With one start and one rise time, the order of the pulses is the order of their goals however long this runs.
    return Array.from({ length: 29 }, (_, i) => {
      let s = first;
      for (let k = 0; k < seconds * 4; k++) s = step(s, 0.25, { mode: "exercise", kmh: i / 2, person: who });
      return s.patient!.bpm;
    });
  };
  const largestFall = (bpm: number[]) => Math.max(...bpm.slice(1).map((b, i) => bpm[i]! - b));

  it.each([
    [[79, 97, 100], 110, 110], [[70, 100, 105], 110, 110],
    [[70, 90, 90, 120], 100, 120], [[79, 97, 100], 90, 100],
  ])("table %j with typed %d starts there, never falls, and ends at %d", (pulses, typed, top) => {
    const bpm = settledBySpeed(pulses, typed);
    expect(bpm[0]).toBeCloseTo(typed, 6);
    expect(bpm.at(-1)).toBeCloseTo(top, 2);
    expect(largestFall(bpm)).toBeLessThan(1e-3);
  });

  it("no rising table gives a falling pulse, whatever resting pulse is typed", () => {
    for (const pulses of [[79, 97, 100], [70, 100, 105], [60, 61, 150], [71, 71, 90, 90, 160], [80, 80]])
      for (let typed = 40; typed <= 110; typed += 10) expect(largestFall(settledBySpeed(pulses, typed, 150))).toBeLessThan(1e-3);
  }, 60_000);

  it("a table whose top is not above its rest gives real numbers and keeps its dip", () => {
    const bpm = settledBySpeed([80, 90, 75], 100);
    expect(bpm.every(Number.isFinite)).toBe(true);
    expect(bpm.at(-1)).toBeCloseTo(95, 2);
  });

  it("a real dip in the simulated table still shows, but no deeper than the simulation's", () => {
    const dip = { ...table, rows: [row(0.3, 71, 60, 14), row(0.7117, 68, 66, 20), row(1.5, 95, 72, 34)] };
    const at = (restBpm: number) => {
      const who = { ...person, restBpm };
      return snapshot(settle(createSession({ ...model, exercise: dip }, who), 900, { mode: "exercise", kmh: 4, person: who })).patient!.bpm;
    };
    expect(at(110)).toBeCloseTo(107, 1);
    expect(at(71)).toBeCloseTo(68, 1);
  });

  it.each([5, 45])("on a jump from 0 to 14 km/h the healthy line is exactly its equation at every step (rise %d s)", (riseS) => {
    const set = structuredClone(healthy);
    for (const net of [set.bpm, set.breathsMin]) net.low[3] = net.high[3] = riseS;
    const each = responses(set, 55, 170, 70);
    const begun = start({ healthy: set });
    const equation = (signal: "bpm" | "breathsMin", t: number) => {
      const of = (sex: "female" | "male") => {
        const { rest, top, bend } = each[sex][signal];
        const goal = rest + (top - rest) * healthyDemand(each[sex], 14) ** bend;
        return goal + (rest - goal) * Math.exp(-t / riseS);
      };
      return (of("female") + of("male")) / 2;
    };
    let furthest = 0;
    run(begun, 120, { mode: "exercise", kmh: 14 }, ({ t, healthy: shown }) => {
      furthest = Math.max(furthest, Math.abs(shown!.bpm - equation("bpm", t)), Math.abs(shown!.breathsMin - equation("breathsMin", t)));
    });
    expect(furthest).toBeLessThan(1e-6);
  });

  it("typing a resting pulse at rest shows it at once, with no slow climb", () => {
    const s = step(start(), 0, { mode: "rest", kmh: 0, person: { ...person, restBpm: 80 } });
    expect(snapshot(s).patient!.bpm).toBeCloseTo(80, 6);
  });

  it.each([["no", null], ["a", healthy]])("the patient takes 45 s up and 60 s down with %s healthy model", (_, h) => {
    let s = run(h ? start() : start({ healthy: null }), 45, { mode: "exercise", kmh: 14 });
    expect(snapshot(s).healthy === null).toBe(h === null);
    expect(snapshot(s).patient!.breathsMin).toBeCloseTo(14 + 20 * (1 - Math.exp(-1)), 1);
    expect(snapshot(s).patient!.bpm).toBeCloseTo(67 + 68 * (1 - Math.exp(-1)), 1);
    const top = snapshot(s).patient!.bpm;
    s = run(s, 60, { mode: "rest" });
    expect(snapshot(s).patient!.bpm).toBeCloseTo(67 + (top - 67) * Math.exp(-1), 1);
  });

  it("shows nothing it has no source for", () => {
    const none = { exercise: null };
    for (const mode of ["rest", "exercise", "attack", "worst"] as const) {
      const now = snapshot(run(start(none), 60, { mode, kmh: 8 }));
      expect(now).toMatchObject({ patient: null, healthy: null, limit: null, beatPhase: 0, breathPhase: 0 });
    }
    expect(panel(start(none)).oxygenNeedLMin).toBeNull();
    expect(panel(start(none)).peak.source).toBe("MECKI 2022");
  });
});

describe("a patient without an exercise simulation", () => {
  const rest: Story["attack"] = { ...attack, bpm: 67, left_ml: 140, pumped_ml: 60, ef_pct: 30, litres_min: 4.02, upper: 120, lower: 80 };
  const none = { exercise: null, rest, size: { heightCm: 170, weightKg: 70 } };
  const open = () => createSession({ ...model, ...none }, person);

  it("has the same healthy line as one with a simulation, and no number for exercise", () => {
    const input = { mode: "exercise", kmh: 9 } as const;
    const now = snapshot(run(open(), 90, input));
    expect(now.patient).toBeNull();
    expect(now.limit).toBeNull();
    expect(now.healthy).toEqual(snapshot(run(start(), 90, input)).healthy);
    expect(panel(open()).healthyOutside).toEqual(panel(start()).healthyOutside);
  });
  it("rests at the heart file's own rest row, whatever the speed", () => {
    const atRest = { bpm: 67, litresMin: 4.02, efPct: 30, upper: 120, lower: 80 };
    expect(snapshot(open()).resting).toEqual(atRest);
    for (const kmh of [0, 8, 14]) expect(snapshot(run(open(), 120, { mode: "exercise", kmh })).resting).toEqual(atRest);
    expect(snapshot(start()).resting).toBeNull();
  });
  it("beats at the resting pulse, while the healthy person has a beat and a breath of their own", () => {
    let beats = 0, healthyBeats = 0, breaths = 0;
    run(run(open(), 300, { mode: "exercise", kmh: 9 }), 60, { mode: "exercise", kmh: 9 }, (now, before) => {
      if (now.beatPhase < before.beatPhase) beats++;
      if (now.healthyBeatPhase < before.healthyBeatPhase) healthyBeats++;
      if (now.healthyBreathPhase < before.healthyBreathPhase) breaths++;
    });
    const { bpm, breathsMin } = snapshot(run(open(), 360, { mode: "exercise", kmh: 9 })).healthy!;
    expect(Math.abs(beats - 67)).toBeLessThanOrEqual(1);
    expect(Math.abs(healthyBeats - bpm)).toBeLessThanOrEqual(2);
    expect(Math.abs(breaths - breathsMin)).toBeLessThanOrEqual(2);
  });
  it("follows the typed resting pulse, and moves to the computed attack", () => {
    const typed = { ...person, restBpm: 80 };
    expect(snapshot(run(open(), 1, { person: typed })).resting!.bpm).toBeCloseTo(80, 6);
    const now = snapshot(run(open(), 60, { mode: "attack" }));
    expect(now.resting!.bpm).toBeCloseTo(100, 1);
    expect(now.resting!.efPct).toBeCloseTo(15, 1);
    expect(now.stage).toBe("starved");
  });
});

describe("when the chaos began", () => {
  it("is the session's own time, and stays the same until the worst case is left", () => {
    const before = run(start(), 5, { mode: "rest" });
    expect(snapshot(run(before, STARVED_S - 1, { mode: "worst" })).chaosAt).toBeNull();
    const chaos = run(before, STARVED_S + 1, { mode: "worst" });
    expect(snapshot(chaos).chaosAt).toBeCloseTo(5 + STARVED_S, 6);
    const stopped = run(chaos, 60, { mode: "worst" });
    expect(snapshot(stopped)).toMatchObject({ stage: "stopped", chaosAt: snapshot(chaos).chaosAt });
    expect(snapshot(run(stopped, 1, { mode: "rest" })).chaosAt).toBeNull();
  });
});

describe("time", () => {
  it("a 600-second gap advances time by at most 0.25 s", () => {
    const s = step(start(), 600, { mode: "exercise", kmh: 14, person });
    expect(snapshot(s).t).toBe(0.25);
    expect(snapshot(s).patient!.bpm - 67).toBeLessThan(5 * 0.25);
  });
  it("a missing or backward step does not move time", () => {
    for (const dt of [0, -1, NaN]) expect(snapshot(step(start(), dt, { mode: "rest", kmh: 0, person })).t).toBe(0);
  });
  it("does not change the session it was given", () => {
    const s = start();
    const copy = structuredClone(s);
    step(s, 0.2, { mode: "worst", kmh: 8, person });
    expect(s).toEqual(copy);
  });
  it("beats and breaths advance at the shown pulse and breathing rate", () => {
    let beats = 0, breaths = 0, sumBpm = 0, sumBreaths = 0;
    run(start(), 120, { mode: "exercise", kmh: 6 }, (now, before) => {
      expect(now.beatPhase).toBeGreaterThanOrEqual(0);
      expect(now.beatPhase).toBeLessThan(1);
      beats += (now.beatPhase - before.beatPhase + 1) % 1;
      breaths += (now.breathPhase - before.breathPhase + 1) % 1;
      sumBpm += now.patient!.bpm / 3600;
      sumBreaths += now.patient!.breathsMin / 3600;
    });
    expect(beats).toBeCloseTo(sumBpm, 3);
    expect(breaths).toBeCloseTo(sumBreaths, 3);
  });
});

describe("heart attack and worst case", () => {
  it("the attack starts from the exercise and settles on the heart file's attack row", () => {
    const running = run(start(), 300, { mode: "exercise", kmh: 9 });
    const before = snapshot(running);
    const first = snapshot(step(running, 1 / 60, { mode: "attack", kmh: 9, person }));
    expect(Math.abs(first.patient!.bpm - before.patient!.bpm)).toBeLessThan(5 / 60);
    expect(first).toMatchObject({ stage: "starved", kmh: 0 });
    const later = snapshot(run(running, 900, { mode: "attack", kmh: 3 }));
    expect(later.patient!.bpm).toBeCloseTo(100, 3);
    expect(later.patient).toMatchObject({ breathsMin: expect.closeTo(14, 1) as number, airLMin: expect.closeTo(7, 1) as number });
    expect(later.patient!.litresMin).toBeCloseTo(3, 3);
    expect(later.patient!.efPct).toBeCloseTo(15, 3);
    expect([later.patient!.upper, later.patient!.lower].map(Math.round)).toEqual([105, 75]);
    expect(later.stage).toBe("starved");
    // The healthy line stays at 9 km/h, whatever the slider now says.
    expect(later.healthy!.bpm).toBeCloseTo(snapshot(run(running, 900, { mode: "exercise", kmh: 9 })).healthy!.bpm, 6);
    expect(panel(run(running, 1, { mode: "attack", kmh: 3 })).healthyKmh).toBe(9);
  });

  it("worst case goes starved → chaos → stopped; blood flow is under 0.1 L/min within 10 s of chaos; the healthy line keeps running", () => {
    const running = run(start(), 60, { mode: "exercise", kmh: 9 });
    const stages: [string, number][] = [];
    const seen: Snapshot[] = [];
    run(running, 90, { mode: "worst", kmh: 9 }, (now) => {
      if (stages.at(-1)?.[0] !== now.stage) stages.push([now.stage, now.t - 60]);
      seen.push(now);
    });
    expect(stages.map(([stage]) => stage)).toEqual(["starved", "chaos", "stopped"]);
    expect(stages[1]![1]).toBeCloseTo(12, 1);
    expect(stages[2]![1]).toBeCloseTo(52, 1);
    const at = (seconds: number) => seen[Math.round(seconds * 60) - 1]!;
    expect(at(22).patient!.litresMin).toBeLessThan(0.1);
    expect(at(22).patient).toMatchObject({ bpm: 0, efPct: 0, airLMin: null });
    const last = at(12 - 1 / 30).patient!;
    const mean = last.lower + (last.upper - last.lower) / 3;
    expect(at(12 + 2.6).patient!.upper).toBeCloseTo(12 + (mean - 12) * Math.exp(-1), 0);
    expect(at(89).patient!.upper).toBeCloseTo(12, 1);
    expect(at(40).patient!.breathsMin).toBeGreaterThan(0);
    expect(at(40).patient!.breathsMin).toBeLessThan(10);
    expect(at(60).patient).toMatchObject({ breathsMin: 0, airLMin: 0, bpm: 0, litresMin: 0 });
    expect(at(60).beatPhase).toBe(at(13).beatPhase);
    expect(at(89).healthy!.bpm).toBeGreaterThan(at(1).healthy!.bpm);
  });

  it("in the worst case the patient slows evenly from the present speed to a stop when the chaos begins", () => {
    const running = run(start(), 300, { mode: "exercise", kmh: 9 });
    const worst = (s: Session, seconds: number) => snapshot(step(settle(s, seconds, { mode: "worst", kmh: 9 }), 0, { mode: "worst", kmh: 9, person }));
    expect(worst(running, 0)).toMatchObject({ kmh: 9, stage: "starved" });
    expect(worst(running, 6).kmh).toBeCloseTo(4.5, 6);
    expect(worst(running, 6).limit).toBeNull();
    expect(worst(running, 12.1)).toMatchObject({ kmh: 0, stage: "chaos" });
    expect(worst(running, 13).kmh).toBe(0);
    run(running, 13, { mode: "worst", kmh: 3 }, (now, before) => {
      if (before.mode === "worst") expect(now.kmh).toBeLessThanOrEqual(before.kmh);
      expect(now.kmh === 0).toBe(now.stage === "chaos");
      expect(before.kmh - now.kmh).toBeLessThan(0.02);
    });
    expect(panel(settle(running, 13, { mode: "worst" })).healthyKmh).toBe(9);
  });

  it("while slowing, blood values head for the attack row and breathing for the table at the falling speed", () => {
    let s = run(start(), 300, { mode: "exercise", kmh: 5 });
    for (let i = 0; i < 60; i++) {
      const before = s.patient!;
      s = step(s, 0.1, { mode: "worst", kmh: 5, person });
      const o2 = Math.max(0.3, oxygenNeed(s.kmh, 70)); // 5 km/h needs 0.83 L/min: between the first two rows
      const goal = 14 + (8 * (o2 - 0.3)) / 0.6;
      const tau = goal > before.breathsMin ? 45 : 60;
      expect(s.patient!.breathsMin).toBeCloseTo(goal + (before.breathsMin - goal) * Math.exp(-0.1 / tau), 9);
      expect(s.patient!.efPct).toBeCloseTo(15 + (before.efPct - 15) * Math.exp(-0.1 / 4), 9);
    }
  });

  it("a worst case started from rest or from a heart attack does not start the patient moving", () => {
    const attacked = run(run(start(), 60, { mode: "exercise", kmh: 9 }), 5, { mode: "attack", kmh: 9 });
    for (const s of [start(), attacked]) run(s, 14, { mode: "worst", kmh: 9 }, (now) => expect(now.kmh).toBe(0));
  });

  it("leaving worst case returns to rest", () => {
    const dead = run(run(start(), 60, { mode: "exercise", kmh: 9 }), 90, { mode: "worst", kmh: 9 });
    const fresh = snapshot(start());
    expect(snapshot(step(dead, 0, { mode: "rest", kmh: 9, person }))).toEqual(fresh);
    expect(snapshot(step(dead, 0, { mode: "exercise", kmh: 9, person }))).toEqual({ ...fresh, mode: "exercise", kmh: 9, limit: "range" });
  });
});

describe("where the healthy line leaves its data", () => {
  // The made-up file covers women 22-42 and men 20-60, up to 12.5 and 13.5 km/h, and 90 s at one running speed.
  const inside: Person = { age: 30, restBpm: 67, sex: null };
  const outside = (over: { person?: Partial<Person>; height?: number; weight?: number; kmh?: number; seconds?: number; mode?: Input["mode"] }) => {
    const who = { ...inside, ...over.person };
    const exercise = { ...table, height_cm: over.height ?? 170, weight_kg: over.weight ?? 70 };
    const s = createSession({ ...model, exercise }, who);
    return panel(settle(s, over.seconds ?? 1, { mode: over.mode ?? "exercise", kmh: over.kmh ?? 5, person: who })).healthyOutside;
  };

  it("says nothing inside the data, or with no healthy line", () => {
    expect(outside({})).toEqual([]);
    expect(panel(start({ healthy: null })).healthyOutside).toEqual([]);
    expect(panel(start({ exercise: null })).healthyOutside).toEqual([]);
  });
  it("names the default person's age: past the women's range, inside the men's", () => {
    expect(panel(createSession(model, DEFAULT_PERSON)).healthyOutside).toEqual(["Age 55 is outside the data (22 to 42 for women)."]);
    expect(outside({ person: { age: 55, sex: "male" } })).toEqual([]);
    expect(outside({ person: { age: 70 } })).toEqual(["Age 70 is outside the data (22 to 42 for women, 20 to 60 for men)."]);
  });
  it("names height and weight", () => {
    expect(outside({ height: 184, person: { sex: "male" } })).toEqual([]);
    expect(outside({ height: 184 })).toEqual(["Height 184 cm is outside the data (150 to 175 for women)."]);
    expect(outside({ weight: 45, person: { sex: "female" } })).toEqual(["Weight 45 kg is outside the data (50 to 75 for women)."]);
  });
  it("names a speed faster than the tests reached", () => {
    expect(outside({ kmh: 13, person: { sex: "male" } })).toEqual([]);
    expect(outside({ kmh: 13 })).toContain("13 km/h is faster than the tests cover (up to 12.5 for women).");
  });
  it("names an effort above this sort of person's expected top speed", () => {
    const limited = structuredClone(healthy);
    limited.peakNeed.low = limited.peakNeed.high = [30]; // reached just under 8 km/h
    const at = (kmh: number, sex: Person["sex"]) =>
      panel(settle(createSession({ ...model, healthy: limited }, { ...inside, sex }), 1, { mode: "exercise", kmh, person: { ...inside, sex } })).healthyOutside;
    expect(at(7.5, null)).toEqual([]);
    expect(at(9, "female")).toEqual(["9 km/h is above the top speed expected for a woman of this age and build."]);
    expect(at(9, null)).toEqual(["9 km/h is above the top speed expected for a woman or a man of this age and build."]);
  });
  it("names a running speed held longer than the tests held one", () => {
    const held = "This running speed has been held for longer than the tests cover (90 s).";
    expect(outside({ kmh: 9, seconds: 89 })).toEqual([]);
    expect(outside({ kmh: 9, seconds: 91 })).toEqual([held]);
    expect(outside({ kmh: 7.9, seconds: 200 })).toEqual([]);
    // Small changes within a quarter of a km/h either way still count as one speed; a larger one starts again.
    const go = (s: Session, kmh: number, seconds: number, mode: Input["mode"] = "exercise") => settle(s, seconds, { mode, kmh, person: inside });
    const ran = go(createSession(model, inside), 9, 60);
    expect(panel(go(ran, 9.4, 40)).healthyOutside).toEqual([held]);
    expect(panel(go(ran, 10, 40)).healthyOutside).toEqual([]);
    // Drifting: only the part that stays within the band of the present speed counts.
    const drifted = go(go(ran, 9.4, 40), 9.8, 40);
    expect(panel(drifted).healthyOutside).toEqual([]);
    expect(panel(go(drifted, 9.8, 15)).healthyOutside).toEqual([held]);
    // The healthy person keeps running through the patient's heart attack.
    expect(panel(go(ran, 0, 40, "attack")).healthyOutside).toEqual([held]);
    expect(panel(go(ran, 0, 40, "rest")).healthyOutside).toEqual([]);
  });
  it("says so when the file has too few people of one sex to give a range", () => {
    const few = structuredClone(madeUp("exercise/healthy-response.json")) as { range: { female: unknown } };
    few.range.female = null;
    const s = createSession({ ...model, healthy: parseHealthy(few as unknown as HealthyModel) }, inside);
    expect(panel(s).healthyOutside).toEqual(["The data has too few women to say what it covers."]);
  });
});

describe("what the doctor's panel needs", () => {
  it("gives the peak with its range and source, and the oxygen need", () => {
    const now = panel(run(start(), 1, { mode: "exercise", kmh: 5 }));
    expect(now.peak).toMatchObject({ source: "MECKI 2022", spread: 17.5 });
    expect([now.peak.low, now.peak.high].map(Math.round)).toEqual([102, 137]);
    expect(now.oxygenNeedLMin).toBeCloseTo(oxygenNeed(5, 70), 9);
    expect(now.tableTopLMin).toBe(1.5);
  });
  it("uses the spread measured on the treadmill tests for the healthy equation, when there is one", () => {
    const strong = (h: typeof healthy | null) => panel(createSession({ ...model, efPct: 63, healthy: h }, person)).peak;
    expect(strong({ ...healthy, peakSpreadBpm: 12.5 })).toMatchObject({ centre: 169.5, spread: 12.5, spreadSource: "treadmill tests" });
    expect(strong(null)).toMatchObject({ spread: 9.1, spreadSource: "treadmill tests" });
  });
  it("lists every assumption in a plain sentence", () => {
    expect(new Set(ASSUMPTIONS.map((a) => a.id)).size).toBe(ASSUMPTIONS.length);
    const all = ASSUMPTIONS.map((a) => a.text).join(" ");
    for (const said of [/healthy person keeps going/i, /anaemia/i, /air breathed/i, /volume pumped per beat/i, /never makes the pulse fall as speed rises/i, /worst case the patient slows evenly to a stop/i,
      /patient's .*45 s to rise and 60 s to recover.*tests/i])
      expect(all).toMatch(said);
    for (const a of ASSUMPTIONS) expect(a.text).toMatch(/^[A-Z].{20,}\.$/);
  });
});
