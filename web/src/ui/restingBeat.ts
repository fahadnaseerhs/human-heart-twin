// A heart beating at rest, for the two hearts that are compared. Its numbers are the heart file's own rest row.
import type { StoryRow } from "../data/types";
import type { Snapshot } from "../sim/types";

/** `seconds` is any steadily running clock. Hearts with the same pulse then beat together. */
export function restingBeat(row: StoryRow, seconds: number): Snapshot {
  return {
    t: seconds, mode: "rest", kmh: 0, healthy: null, resting: null, limit: null, stage: "steady", chaosAt: null,
    beatPhase: (seconds * (row.bpm / 60)) % 1, breathPhase: 0, healthyBeatPhase: 0, healthyBreathPhase: 0,
    patient: {
      bpm: row.bpm, breathsMin: 0, airLMin: null, litresMin: row.litres_min, efPct: row.ef_pct, upper: row.upper, lower: row.lower,
    },
  };
}
