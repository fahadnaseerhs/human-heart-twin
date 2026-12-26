// What the body is living through, moment by moment. Pure: no clock and no page, so `step` with the same
// inputs always gives the same result. The patient's values come from the exercise table and the heart file's
// attack row; the healthy line comes from the learned model; assumptions.ts lists everything else.
import type { ExerciseTable, StoryRow } from "../data/types";
import {
  ATTACK_S, BREATHING_STOPS_S, FALL_S, GASP_EASE_S, GASPS_MIN, PRESSURE_FALL_S, PRESSURE_LEFT_MMHG, PULSE_CHANGE_PER_S,
  PULSE_LIMITS, RISE_S, STARVED_S,
} from "./assumptions";
import { oxygenNeed } from "./energy";
import { peakBpm, type Peak } from "./peak";
import {
  averageOfSexes, ease, healthyDemand, hold, outsideData, respond, responseGoal, responses, type BySex, type Healthy, type Held, type Pair, type Responses,
} from "./response";
import type { Mode, Person, Reading, Snapshot } from "./types";

/** The longest step taken at once, so a hidden tab never makes time leap. */
const MAX_STEP_S = 0.25;

export interface Size {
  heightCm: number;
  weightKg: number;
}

/** What the session is built from; none of it changes while the session runs. */
export interface Model {
  exercise: ExerciseTable | null;
  attack: StoryRow;
  /** The heart file's rest row, used when there is no exercise table. */
  rest?: StoryRow;
  /** The patient's height and weight, for the healthy line when there is no exercise table to give them. */
  size?: Size | null;
  healthy: Healthy | null;
  /** Share pumped out at rest, measured on the MRI. */
  efPct: number;
}

export interface Input {
  mode: Mode;
  kmh: number;
  person: Person;
}

/** A reading, and the volume behind its blood flow. */
export interface Patient extends Reading {
  /** Pumped out with each beat, ml. Flow is always the pulse times this. */
  pumpedMl: number;
}

type Resting = Omit<Patient, "breathsMin" | "airLMin">;

export interface Session {
  model: Model;
  person: Person;
  mode: Mode;
  t: number;
  /** Seconds in this mode. */
  modeS: number;
  /** How fast the patient moves: the chosen speed in exercise, slowing to 0 as the worst case begins, else 0. */
  kmh: number;
  /** The patient's speed when this mode began. */
  startKmh: number;
  /** How fast the healthy person moves; they keep going when the patient cannot. */
  healthyKmh: number;
  /** The healthy person's latest stretch at one running speed. */
  held: Held;
  patient: Patient | null;
  /** This patient not exercising; only when there is no exercise table. */
  resting: Resting | null;
  /** The effort, or the recovery after it: the only time the peak limit means anything. */
  exercised: boolean;
  healthy: BySex<Pair> | null;
  /** The learned response of a healthy person of this age and build; follows `person`. */
  body: BySex<Responses> | null;
  /** Mean pressure when the pumping stopped; null while the heart beats. */
  pressureAtChaos: number | null;
  beatPhase: number;
  breathPhase: number;
  healthyBeatPhase: number;
  healthyBreathPhase: number;
  /** Session time at which the rhythm turned chaotic; null while it has not. */
  chaosAt: number | null;
}

const clamp = (x: number, low: number, high: number) => Math.min(Math.max(x, low), high);
const withFlow = <R extends { bpm: number; pumpedMl: number }>(r: R) => ({ ...r, litresMin: (r.bpm * r.pumpedMl) / 1000 });
const mix = (a: number, b: number, u: number) => a + (b - a) * u;

/** The table at one speed, held at its ends. `top` is how far up the table this is, 0 to 1. */
function simulated(table: ExerciseTable, kmh: number): { reading: Patient; top: number } {
  const { rows } = table;
  const first = rows[0]!, last = rows.at(-1)!;
  // Standing still is the table's own rest row, whatever small oxygen need the formula gives it.
  const o2 = kmh > 0 ? clamp(oxygenNeed(kmh, table.weight_kg), first.o2_l_min, last.o2_l_min) : first.o2_l_min;
  const i = Math.max(1, rows.findIndex((r) => r.o2_l_min >= o2));
  const b = rows[i] ?? first, a = rows[i - 1]!;
  const u = b === a ? 0 : (o2 - a.o2_l_min) / (b.o2_l_min - a.o2_l_min);
  const at = (k: "bpm" | "breaths_min" | "air_l_min" | "pumped_ml" | "ef_pct" | "upper" | "lower") => mix(a[k], b[k], u);
  return {
    reading: withFlow({
      bpm: at("bpm"), breathsMin: at("breaths_min"), airLMin: at("air_l_min"), pumpedMl: at("pumped_ml"),
      efPct: at("ef_pct"), upper: at("upper"), lower: at("lower"),
    }),
    top: last === first ? 0 : (o2 - first.o2_l_min) / (last.o2_l_min - first.o2_l_min),
  };
}

const aboveTable = (table: ExerciseTable, kmh: number) =>
  kmh > 0 && oxygenNeed(kmh, table.weight_kg) > table.rows.at(-1)!.o2_l_min + 1e-9;

/**
 * The simulated pulse `now`, moved to start from the typed resting pulse. A rising table never gives a falling pulse,
 * and where the simulation itself dips below its rest, the dip stays.
 */
function pulseFromTypedRest(now: number, top: number, rest: number, last: number, typed: number): number {
  // Typed at or below the simulated rest: a shift that fades out towards the top of the table.
  if (typed <= rest) return now + (typed - rest) * (1 - top);
  // Typed above it: the rise is squeezed to end at the table's top, or is flat when the typed pulse is already past that.
  const scale = last > rest ? clamp((last - typed) / (last - rest), 0, 1) : 0;
  return typed + (now - rest) * (now < rest ? 1 : scale);
}

/**
 * Where the patient's values are heading while the heart beats. In an attack and the worst case the blood values come
 * from the attack row; breathing always comes from the table at the patient's present speed.
 */
function patientGoal(model: Model, table: ExerciseTable, mode: Mode, kmh: number, person: Person): Patient {
  const { reading, top } = simulated(table, kmh);
  if (mode === "attack" || mode === "worst") {
    const { bpm, pumped_ml, ef_pct, upper, lower } = model.attack;
    return withFlow({ ...reading, bpm, pumpedMl: pumped_ml, efPct: ef_pct, upper, lower });
  }
  const bpm = pulseFromTypedRest(reading.bpm, top, table.rows[0]!.bpm, table.rows.at(-1)!.bpm, person.restBpm);
  return withFlow({ ...reading, bpm: clamp(bpm, ...PULSE_LIMITS) });
}

/** Where the resting values are heading when there is no exercise table. */
function restingGoal({ rest, attack }: Model, mode: Mode, person: Person): Resting {
  const row = mode === "attack" ? attack : rest!;
  return withFlow({
    bpm: mode === "attack" ? attack.bpm : person.restBpm,
    pumpedMl: row.pumped_ml, efPct: row.ef_pct, upper: row.upper, lower: row.lower,
  });
}

const sizeOf = ({ exercise, size }: Model): Size | null =>
  exercise ? { heightCm: exercise.height_cm, weightKg: exercise.weight_kg } : (size ?? null);

function healthyFor(model: Model, person: Person): BySex<Responses> | null {
  const size = sizeOf(model);
  return model.healthy && size && responses(model.healthy, person.age, size.heightCm, size.weightKg);
}

const eachSex = <T>(f: (sex: "female" | "male") => T): BySex<T> => ({ female: f("female"), male: f("male") });

const healthyGoal = (r: Responses, kmh: number): Pair => {
  const demand = healthyDemand(r, kmh);
  return { bpm: responseGoal(r.bpm, demand), breathsMin: responseGoal(r.breathsMin, demand) };
};

/** A session that has been at rest long enough to settle. */
export function createSession(model: Model, person: Person): Session {
  const body = healthyFor(model, person);
  return {
    model, person: { ...person }, mode: "rest", t: 0, modeS: 0, kmh: 0, startKmh: 0, healthyKmh: 0, held: [],
    patient: model.exercise && patientGoal(model, model.exercise, "rest", 0, person),
    resting: !model.exercise && model.rest ? restingGoal(model, "rest", person) : null,
    exercised: false, chaosAt: null,
    healthy: body && eachSex((sex) => healthyGoal(body[sex], 0)),
    body, pressureAtChaos: null, beatPhase: 0, breathPhase: 0, healthyBeatPhase: 0, healthyBreathPhase: 0,
  };
}

/**
 * Typing another age or resting pulse is a correction, not something the body does: the values move at once by as
 * much as their goals do, instead of drifting there over a minute.
 */
function correctPerson(s: Session, person: Person): Session {
  const { age, restBpm, sex } = s.person;
  if (age === person.age && restBpm === person.restBpm && sex === person.sex) return s;
  const { model } = s;
  let { patient, healthy, resting } = s;
  if (resting) {
    const bpm = resting.bpm + restingGoal(model, s.mode, person).bpm - restingGoal(model, s.mode, s.person).bpm;
    resting = withFlow({ ...resting, bpm: clamp(bpm, ...PULSE_LIMITS) });
  }
  if (patient && s.pressureAtChaos === null) {
    const bpm = (p: Person) => patientGoal(model, model.exercise!, s.mode, s.kmh, p).bpm;
    patient = withFlow({ ...patient, bpm: clamp(patient.bpm + bpm(person) - bpm(s.person), ...PULSE_LIMITS) });
  }
  const before = s.body, after = healthyFor(model, person);
  if (healthy && before && after) {
    const old = healthy;
    healthy = eachSex((sex) => {
      const from = healthyGoal(before[sex], s.healthyKmh), to = healthyGoal(after[sex], s.healthyKmh);
      return { bpm: old[sex].bpm + to.bpm - from.bpm, breathsMin: old[sex].breathsMin + to.breathsMin - from.breathsMin };
    });
  }
  return { ...s, person: { ...person }, patient, resting, healthy, body: after };
}

/** One step of the heart's own values towards their goal, the pulse no faster than its limit. */
function beat(now: Resting, goal: Resting, attacked: boolean, dt: number): Resting {
  const [rise, fall] = attacked ? [ATTACK_S, ATTACK_S] : [RISE_S, FALL_S];
  const next = (k: "bpm" | "pumpedMl" | "efPct" | "upper" | "lower") => ease(now[k], goal[k], dt, rise, fall);
  const most = PULSE_CHANGE_PER_S * dt;
  return withFlow({
    bpm: clamp(now.bpm + clamp(next("bpm") - now.bpm, -most, most), ...PULSE_LIMITS),
    pumpedMl: next("pumpedMl"), efPct: next("efPct"), upper: next("upper"), lower: next("lower"),
  });
}

function beatingPatient(s: Session, now: Patient, dt: number): Patient {
  const goal = patientGoal(s.model, s.model.exercise!, s.mode, s.kmh, s.person);
  return {
    ...beat(now, goal, s.mode === "attack" || s.mode === "worst", dt),
    breathsMin: ease(now.breathsMin, goal.breathsMin, dt, RISE_S, FALL_S),
    airLMin: ease(now.airLMin!, goal.airLMin!, dt, RISE_S, FALL_S),
  };
}

/** The patient once the rhythm is chaotic: nothing is pumped, pressure drains away, breathing ends in gasps. */
function failingPatient(now: Patient, pressureAtChaos: number, chaosS: number, dt: number): Patient {
  const left = Math.max(0, pressureAtChaos - PRESSURE_LEFT_MMHG) * Math.exp(-chaosS / PRESSURE_FALL_S);
  const pressure = Math.min(pressureAtChaos, PRESSURE_LEFT_MMHG) + left;
  const stopped = chaosS >= BREATHING_STOPS_S;
  return {
    bpm: 0, pumpedMl: 0, litresMin: 0, efPct: 0, upper: pressure, lower: pressure,
    breathsMin: stopped ? 0 : ease(now.breathsMin, GASPS_MIN, dt, GASP_EASE_S, GASP_EASE_S),
    airLMin: stopped ? 0 : null, // nothing tells us how much air a gasp moves
  };
}

const turn = (phase: number, perMinute: number, dt: number) => (phase + (perMinute * dt) / 60) % 1;

/** The session `dtSeconds` later. A step of 0 applies the input without moving time. */
export function step(before: Session, dtSeconds: number, input: Input): Session {
  const dt = dtSeconds > 0 ? Math.min(dtSeconds, MAX_STEP_S) : 0;
  const { mode } = input;
  // Leaving the worst case starts over: a body does not come back from it.
  let s = before.mode === "worst" && mode !== "worst" ? createSession(before.model, input.person) : correctPerson(before, input.person);
  if (mode !== s.mode) s = { ...s, mode, modeS: 0, startKmh: s.kmh };

  const modeS = s.modeS + dt;
  const slowed = s.startKmh * Math.max(0, 1 - modeS / STARVED_S);
  const kmh = mode === "exercise" ? input.kmh : mode === "worst" ? slowed : 0;
  const healthyKmh = mode === "attack" || mode === "worst" ? s.healthyKmh : kmh;
  const exercised = mode === "exercise" || (mode === "rest" && s.exercised);
  s = { ...s, t: s.t + dt, modeS, kmh, healthyKmh, exercised, held: hold(s.held, healthyKmh, dt) };

  // Kept, not worked out again each time: rounding would move it.
  s.chaosAt = mode === "worst" && modeS >= STARVED_S ? (s.chaosAt ?? s.t - (modeS - STARVED_S)) : null;

  const { body, healthy: now } = s;
  if (now && body) {
    s.healthy = eachSex((sex) => {
      const demand = healthyDemand(body[sex], healthyKmh);
      return {
        bpm: respond(body[sex].bpm, demand, now[sex].bpm, dt),
        breathsMin: respond(body[sex].breathsMin, demand, now[sex].breathsMin, dt),
      };
    });
    const shown = averageOfSexes(s.healthy, s.person.sex);
    s.healthyBeatPhase = turn(s.healthyBeatPhase, shown.bpm, dt);
    s.healthyBreathPhase = turn(s.healthyBreathPhase, shown.breathsMin, dt);
  }

  if (s.resting) {
    s.resting = beat(s.resting, restingGoal(s.model, mode, s.person), mode === "attack", dt);
    s.beatPhase = turn(s.beatPhase, s.resting.bpm, dt);
  }
  if (s.patient) {
    const chaosS = modeS - STARVED_S;
    if (mode === "worst" && chaosS >= 0) {
      s.pressureAtChaos ??= s.patient.lower + (s.patient.upper - s.patient.lower) / 3;
      s.patient = failingPatient(s.patient, s.pressureAtChaos, chaosS, dt);
    } else {
      s.patient = beatingPatient(s, s.patient, dt);
    }
    s.beatPhase = turn(s.beatPhase, s.patient.bpm, dt);
    s.breathPhase = turn(s.breathPhase, s.patient.breathsMin, dt);
  }
  return s;
}

function stageOf(s: Session): Snapshot["stage"] {
  if (s.mode === "attack") return "starved";
  if (s.mode !== "worst") return "steady";
  const chaosS = s.modeS - STARVED_S;
  if (chaosS < 0) return "starved";
  return chaosS < BREATHING_STOPS_S ? "chaos" : "stopped";
}

function limitOf(s: Session): Snapshot["limit"] {
  const { exercise, efPct } = s.model;
  if (!s.patient || !exercise) return null;
  if (s.mode === "exercise" && aboveTable(exercise, s.kmh)) return "range";
  return s.exercised && s.patient.bpm >= peakBpm(s.person.age, s.person.restBpm, efPct).centre ? "peak" : null;
}

function readingOf({ bpm, breathsMin, airLMin, litresMin, efPct, upper, lower }: Patient): Reading {
  return { bpm, breathsMin, airLMin, litresMin, efPct, upper, lower };
}

const restingOf = ({ bpm, litresMin, efPct, upper, lower }: Resting) => ({ bpm, litresMin, efPct, upper, lower });

export function snapshot(s: Session): Snapshot {
  return {
    t: s.t, mode: s.mode, kmh: s.kmh,
    patient: s.patient && readingOf(s.patient),
    healthy: s.healthy && averageOfSexes(s.healthy, s.person.sex),
    resting: s.resting && restingOf(s.resting),
    limit: limitOf(s), stage: stageOf(s), chaosAt: s.chaosAt,
    beatPhase: s.beatPhase, breathPhase: s.breathPhase, healthyBeatPhase: s.healthyBeatPhase, healthyBreathPhase: s.healthyBreathPhase,
  };
}

export interface Panel {
  /** Published estimate of this person's peak pulse, beats a minute. */
  peak: Peak & { low: number; high: number; spreadSource: "published" | "treadmill tests" };
  /** L/min at the patient's present speed; null when their weight is not known. */
  oxygenNeedLMin: number | null;
  /** The highest oxygen need this heart was simulated at, L/min. */
  tableTopLMin: number | null;
  /** The speed behind the healthy line, which keeps going when the patient stops. */
  healthyKmh: number;
  /** Plain reasons why the healthy line is outside its data here; empty when it is inside, or when there is no line. */
  healthyOutside: string[];
}

export function panel(s: Session): Panel {
  const { exercise, healthy, efPct } = s.model;
  const peak = peakBpm(s.person.age, s.person.restBpm, efPct);
  // The healthy file holds the spread of the healthy equation measured on the treadmill tests.
  const tanaka = peak.source === "Tanaka 2001";
  const spread = tanaka && healthy ? healthy.peakSpreadBpm : peak.spread;
  const size = sizeOf(s.model);
  return {
    peak: { ...peak, spread, low: peak.centre - spread, high: peak.centre + spread, spreadSource: tanaka ? "treadmill tests" : "published" },
    oxygenNeedLMin: exercise && oxygenNeed(s.kmh, exercise.weight_kg),
    tableTopLMin: exercise && exercise.rows.at(-1)!.o2_l_min,
    healthyKmh: s.healthyKmh,
    healthyOutside:
      healthy && size && s.body
        ? outsideData(
            healthy, s.body, s.person.sex,
            { age: s.person.age, ...size }, s.healthyKmh, s.held,
          )
        : [],
  };
}
