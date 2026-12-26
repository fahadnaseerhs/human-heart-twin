// Turns the session's snapshot into what the heart shows: where in the beat it is, and how far it fills
// and squeezes. Pure functions: the only clock is the snapshot's.
import type { HeartInfo } from "../data/types";
import type { Reading, Snapshot } from "../sim/types";

/** Every heart file describes one beat of 900 "heart milliseconds", whatever the pulse. */
export const BEAT = 900;
const SQUEEZE = 400; // heart ms in which the lower chambers contract; it starts EARLY before the wall signal
const EARLY = 60;
/** The page shows whole mL, so a smaller difference cannot be seen in the numbers either. */
const WHOLE_ML = 1;

export const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x));
export const ease = (x: number, a: number, b: number) => {
  const u = clamp((x - a) / (b - a));
  return u * u * (3 - 2 * u);
};
export const wrap = (t: number) => ((t % BEAT) + BEAT) % BEAT;
export const mix = (a: number, b: number, u: number) => a + (b - a) * u;

/** How squeezed the lower chambers are: 0 at the fullest moment, 1 at the tightest. From the MRI's volume curve. */
export function squeezeAt(info: HeartInfo, t: number): number {
  const b = info.beat;
  const x = wrap(t - info.ventClock) / info.step;
  const i = Math.floor(x) % b.length;
  return mix(b[i]!, b[(i + 1) % b.length]!, x - Math.floor(x));
}

/** The upper chambers' small squeeze just before. Typical timing, borrowed. */
export const kickAt = (info: HeartInfo, t: number) =>
  Math.sin(Math.PI * clamp(wrap(t - info.atrialSignal - 20) / 150)) ** 2;

/** Heart time at the fullest moment, where squeezing starts and `beatPhase` is 0. */
export const squeezeStart = (info: HeartInfo) => wrap(info.ventClock + info.beat.indexOf(Math.min(...info.beat)) * info.step);

/**
 * Heart time for a place in the beat. A faster beat mostly shortens the resting part (typical: the squeeze
 * shortens with the square root of the beat), so the two parts run at different speeds.
 */
export function heartTime(info: HeartInfo, phase: number, bpm: number): number {
  const beatMs = 60000 / bpm;
  const squeezeMs = SQUEEZE * Math.sqrt(beatMs / BEAT);
  const share = squeezeMs / (squeezeMs + Math.max(120, beatMs - squeezeMs));
  const from = info.ventClock - EARLY;
  const done = wrap(squeezeStart(info) - from) / SQUEEZE; // part of the squeeze window before phase 0
  const p = wrap(phase * BEAT) / BEAT + done * share;
  const inBeat = p < share ? (p / share) * SQUEEZE
    : p < 1 ? SQUEEZE + ((p - share) / (1 - share)) * (BEAT - SQUEEZE)
    : BEAT + ((p - 1) / share) * SQUEEZE;
  return wrap(from + inBeat);
}

export const pumpedMl = (r: Reading) => (r.bpm > 0 ? (r.litresMin * 1000) / r.bpm : 0);

export interface Shape {
  /** Squeeze at the fullest and tightest moment of the beat: 0 is the file's full shape, 1 its squeezed shape. */
  from: number;
  to: number;
  /** False when the numbers call for a size that no measured or calculated shape covers. */
  exact: boolean;
  /** One plain sentence when it is not exact. */
  note: string | null;
}

export const FULL_SHAPE: Shape = { from: 0, to: 0, exact: true, note: null };
export const STOPPED_SHAPE: Shape = {
  from: 0, to: 0, exact: false,
  note: "The heart is drawn relaxed at its full scan size. Its true size after it stops is not calculated.",
};
const OTHER_HEART: Record<"rest" | "attack", string> = {
  rest: "The drawn movement is still the one from before the heart attack.",
  attack: "The drawn movement is the one from after the heart attack.",
};

/** The volume the left side pumps when this file's shape goes all the way from full to squeezed. */
export const strokeOf = (info: HeartInfo) => info.pipes.find((p) => p.name === "Aorta")!.ml.SX!;
export const isAttack = (info: HeartInfo) => info.name.endsWith("-attack");

/** The part of the file's full-to-squeezed movement that matches the reading, never beyond its two shapes. */
export function shapeFor(info: HeartInfo, r: Reading, mode: Snapshot["mode"]): Shape {
  const full = info.card.measured.lv_edv_ml;
  const stroke = strokeOf(info);
  const pumped = pumpedMl(r);
  if (!(pumped > 0) || !(r.efPct > 0)) return STOPPED_SHAPE;
  const wantFull = (pumped * 100) / r.efPct;
  const from = (full - wantFull) / stroke;
  const to = (full - wantFull + pumped) / stroke;
  const shape: Shape = { from: clamp(from), to: clamp(to), exact: true, note: null };
  const slack = WHOLE_ML / stroke;
  const over = from < -slack, under = to > 1 + slack;
  if (over || under) {
    const size = [
      over ? `fills to ${Math.round(wantFull)} mL` : "",
      under ? `squeezes to ${Math.round(wantFull - pumped)} mL` : "",
    ].filter(Boolean).join(" and ");
    const tight = Math.round(full - stroke);
    shape.note = `The numbers say this heart ${size}. The drawn shapes cover ${tight} to ${Math.round(full)} mL, so the picture stops there.`;
  }
  const attackMode = mode === "attack" || mode === "worst";
  if (attackMode !== isAttack(info)) shape.note = OTHER_HEART[isAttack(info) ? "attack" : "rest"];
  shape.exact = shape.note === null;
  return shape;
}

/** How far the pumping has fallen from the scan's value to the attack's: 0 to 1. Darkens the starved wall. */
export function starvedShare(info: HeartInfo, r: Reading | null): number {
  if (!r) return 1; // a still picture of the attack heart: the area itself is calculated
  const before = info.card.measured.lv_sv_ml;
  const lost = before - strokeOf(info);
  return lost > 0 ? clamp((before - pumpedMl(r)) / lost) : 1;
}

export const hasStopped = (s: Snapshot) => s.stage === "chaos" || s.stage === "stopped";

/** `at`: session time at which the chaos began; null when it began while this view was not looking. */
export interface Chaos {
  at: number | null;
}
const LOOKING_S = 0.5; // snapshots further apart than this may hide when the chaos began

/** The snapshot does not say when the chaos began, so it is only known to a view that saw it happen. */
export function chaosSince(known: Chaos | null, before: Snapshot | null, s: Snapshot): Chaos | null {
  if (!hasStopped(s)) return null;
  const restarted = before !== null && s.t < before.t;
  if (known && !restarted) return known;
  const seen = before !== null && !restarted && !hasStopped(before) && s.t - before.t <= LOOKING_S;
  return { at: seen ? s.t : null };
}
