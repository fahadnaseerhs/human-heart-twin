// What the body and the heart are given to draw. With an exercise simulation both follow the patient. Without one the body
// follows the healthy line and the heart beats at rest: those readings are made here, for the drawing only, so that the
// numbers on the page can never mistake them for the patient's.
import type { HeartState } from "../heart/engine";
import type { Origin } from "../heart/sources";
import { peakBpm } from "../sim/peak";
import type { Panel } from "../sim/session";
import type { Person, Reading, Snapshot } from "../sim/types";

export const HEALTHY_BODY = "A healthy person at this speed, not this patient";
export const STILL_BODY = "The body stands still: there is no exercise simulation and no healthy comparison to follow";
export const RESTING_HEART = "This patient at rest";
export const RESTING_ATTACK = "This patient at rest, with the front artery shut";

export function forBody(s: Snapshot, healthyKmh: number): Snapshot {
  if (s.patient || !s.healthy) return s;
  // The body reads only the pulse, the breaths and the air. How much air a healthy chest moves is not known.
  const patient: Reading = { ...s.healthy, airLMin: null, litresMin: 0, efPct: 0, upper: 0, lower: 0 };
  return { ...s, patient, kmh: healthyKmh, stage: "steady", beatPhase: s.healthyBeatPhase, breathPhase: s.healthyBreathPhase };
}

export function forHeart(s: Snapshot): Snapshot {
  return s.patient || !s.resting ? s : { ...s, patient: { ...s.resting, breathsMin: 0, airLMin: null } };
}

export const bodyLabel = (s: Snapshot) => (s.patient ? null : s.healthy ? HEALTHY_BODY : STILL_BODY);
export const heartLabel = (s: Snapshot) => (s.patient ? null : s.mode === "attack" ? RESTING_ATTACK : RESTING_HEART);

/** Pulse of the drawn body as a share of the estimated peak pulse: the patient's own, or a healthy person's of this age. */
export function effort(s: Snapshot | null, panel: Panel | null, person: Person): number | null {
  if (!s || !panel) return null;
  if (s.patient) return s.patient.bpm / panel.peak.centre;
  const HEALTHY_EF = 60; // any value over 40 picks the equation from healthy adults
  return s.healthy && s.healthy.bpm / peakBpm(person.age, person.restBpm, HEALTHY_EF).centre;
}

const ORIGINS: Record<Origin, string> = {
  patient: "this patient", learned: "learned", reference: "borrowed", simulated: "simulated", drawn: "drawn by choice",
};
export const heartNotes = (state: HeartState) => state.sources.map((s) => `${s.part} (${ORIGINS[s.origin]}): ${s.text}`);
