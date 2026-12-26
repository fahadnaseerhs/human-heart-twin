// The one state every moving part of the page reads: body, heart, numbers and lines.
// The session model (session.ts) is its only source, so nothing on screen moves on its own.

export type Mode = "rest" | "exercise" | "attack" | "worst";

export interface Person {
  age: number;
  restBpm: number;
  sex: "female" | "male" | null;
}

export interface Reading {
  bpm: number;
  breathsMin: number;
  /** Air breathed per minute; null when the source does not give it. */
  airLMin: number | null;
  litresMin: number;
  efPct: number;
  upper: number;
  lower: number;
}

export interface Snapshot {
  /** Seconds since the session began. */
  t: number;
  mode: Mode;
  /** The patient's own speed: chosen in exercise, falling to 0 before the chaos in the worst case, 0 otherwise. */
  kmh: number;
  /** Null when this patient has no exercise simulation. */
  patient: Reading | null;
  /** Null when the learned healthy model is not available. */
  healthy: Pick<Reading, "bpm" | "breathsMin"> | null;
  limit: null | "range" | "peak";
  /**
   * Only when `patient` is null: this patient not exercising, from the heart file's own rest row, or its attack row in
   * a heart attack. It never follows the speed.
   */
  resting: Omit<Reading, "breathsMin" | "airLMin"> | null;
  stage: "steady" | "starved" | "chaos" | "stopped";
  /** Session time at which the rhythm turned chaotic; null while it has not. */
  chaosAt: number | null;
  /** How far through the current heartbeat, 0 to 1, advanced by the patient's pulse, or the resting one. 0 is the start of squeezing. */
  beatPhase: number;
  /** How far through the current breath, 0 to 1, advanced by the patient's breathing rate. 0 is the start of breathing in. */
  breathPhase: number;
  /** The same two for the healthy person. */
  healthyBeatPhase: number;
  healthyBreathPhase: number;
  /**
   * Only from the live heart: how much of the front, right and side artery's wall has stopped, 0 to 1, and the share of
   * one beat's blood that is lost with it.
   */
  shut?: { front: number; right: number; side: number; lost: number };
}
