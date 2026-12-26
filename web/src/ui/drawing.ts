// What the body is given to draw. With an exercise simulation it follows the patient. Without one it follows the healthy
// line: that reading is made here, for the drawing only, so that the numbers on the page can never mistake it for the
// patient's.
import { peakBpm } from "../sim/peak";
import type { Panel } from "../sim/session";
import type { Person, Reading, Snapshot } from "../sim/types";

export const HEALTHY_BODY = "A healthy person at this speed, not this patient";
export const STILL_BODY = "The body stands still: there is no exercise simulation and no healthy comparison to follow";

export function forBody(s: Snapshot, healthyKmh: number): Snapshot {
  if (s.patient || !s.healthy) return s;
  // The body reads only the pulse, the breaths and the air. How much air a healthy chest moves is not known.
  const patient: Reading = { ...s.healthy, airLMin: null, litresMin: 0, efPct: 0, upper: 0, lower: 0 };
  return { ...s, patient, kmh: healthyKmh, stage: "steady", beatPhase: s.healthyBeatPhase, breathPhase: s.healthyBreathPhase };
}

export const bodyLabel = (s: Snapshot) => (s.patient ? null : s.healthy ? HEALTHY_BODY : STILL_BODY);

/** Pulse of the drawn body as a share of the estimated peak pulse: the patient's own, or a healthy person's of this age. */
export function effort(s: Snapshot | null, panel: Panel | null, person: Person): number | null {
  if (!s || !panel) return null;
  if (s.patient) return s.patient.bpm / panel.peak.centre;
  const HEALTHY_EF = 60; // any value over 40 picks the equation from healthy adults
  return s.healthy && s.healthy.bpm / peakBpm(person.age, person.restBpm, HEALTHY_EF).centre;
}
