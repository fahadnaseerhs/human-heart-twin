// The body's movement driven by the real session model, through the whole worst case.
import { describe, expect, it } from "vitest";
import type { ExerciseTable, Story } from "../../src/data/types";
import { nextMotion, startMotion, type Motion } from "../../src/body/gait";
import { STARVED_S } from "../../src/sim/assumptions";
import { createSession, snapshot, step, type Input } from "../../src/sim/session";
import type { Snapshot } from "../../src/sim/types";

const person = { age: 55, restBpm: 67, sex: null };
const row = (o2: number, bpm: number, breaths: number) => ({
  o2_l_min: o2, bpm, full_ml: 200, left_ml: 130, pumped_ml: 70, ef_pct: 35, litres_min: bpm * 0.07,
  upper: 120, lower: 80, breaths_min: breaths, air_l_min: breaths,
});
// Made up.
const exercise: ExerciseTable = {
  version: 1, pid: "patient001", engine: "made-up", height_cm: 170, weight_kg: 70, ef_pct: 35,
  fit: { full_error_pct: 1, ef_error_points: 1 }, covers_o2_l_min: [0.3, 3], rows: [row(0.3, 67, 14), row(3, 150, 36)],
};
const attack: Story["attack"] = {
  bpm: 100, full_ml: 200, left_ml: 170, pumped_ml: 30, ef_pct: 15, litres_min: 3, upper: 105, lower: 75, ai: {}, areas: [],
};
const DT = 1 / 30;

/** Half a minute at 9 km/h, then the worst case. `change` stands in for what the session does not do yet. */
function worstCase(change: (now: Snapshot, seconds: number) => Snapshot = (now) => now) {
  let s = createSession({ exercise, attack, healthy: null, efPct: 35 }, person);
  let m: Motion = startMotion(snapshot(s));
  const go = (input: Partial<Input>) => (s = step(s, DT, { mode: "exercise", kmh: 9, person, ...input }));
  for (let i = 0; i < 30 / DT; i++) m = nextMotion(m, snapshot(go({})));
  const running = m;
  const frames: { seconds: number; now: Snapshot; m: Motion }[] = [];
  for (let i = 1; i <= 60 / DT; i++) {
    const now = change(snapshot(go({ mode: "worst" })), i * DT);
    m = nextMotion(m, now);
    frames.push({ seconds: i * DT, now, m });
  }
  return { running, frames, at: (seconds: number) => frames.find((f) => f.seconds >= seconds)! };
}

describe("the worst case, from the real session", () => {
  // The session is to bring its own speed down across "starved" (Task 10). Until that is merged, the fall is put in here.
  const { running, frames, at } = worstCase((now, seconds) => ({ ...now, kmh: 9 * Math.max(0, 1 - seconds / STARVED_S) }));

  it("slows with the session through the starved stage and stands as chaos begins", () => {
    expect(running.kmh).toBe(9);
    for (const { now, m } of frames) expect(m.kmh).toBeCloseTo(now.kmh, 8);
    expect(at(STARVED_S / 2).m.kmh).toBeCloseTo(4.5, 1);
    expect(at(STARVED_S - 1).m.kmh).toBeGreaterThan(0);
    expect(at(STARVED_S + 0.1).m.kmh).toBe(0);
  });
  it("dims only from chaos on, over 4 s", () => {
    expect(at(STARVED_S - 0.1)).toMatchObject({ now: { stage: "starved" }, m: { light: 1 } });
    expect(at(STARVED_S + 0.1).now.stage).toBe("chaos");
    expect(at(STARVED_S + 3.5).m.light).toBeGreaterThan(0.3);
    expect(at(STARVED_S + 4.2).m.light).toBeCloseTo(0.3, 5);
  });
  it("brings the chest to rest during the gasps, whose air nobody knows, and keeps it there", () => {
    expect(Math.max(...frames.filter((f) => f.seconds < STARVED_S).map((f) => f.m.chestL))).toBeGreaterThan(0.5);
    for (const f of frames.filter((f) => f.seconds > STARVED_S + 1.5)) expect(f.m.chestL).toBe(0);
    expect(frames.at(-1)!.now.stage).toBe("stopped");
  });
  it("stops the chest without a jump", () => {
    frames.slice(1).forEach((f, i) => expect(Math.abs(f.m.chestL - frames[i]!.m.chestL)).toBeLessThan(0.15));
  });
});

it("never moves faster than the session's own speed says, whatever the stage", () => {
  const { at } = worstCase();
  expect(at(STARVED_S + 0.1)).toMatchObject({ now: { kmh: 0 }, m: { kmh: 0 } });
});
