import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { HealthyModel, Patient } from "../../src/data/types";
import { createStore, HISTORY_SECONDS } from "../../src/state/store";

const madeUp = (name: string): unknown =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../fixtures/made-up/${name}`, import.meta.url)), "utf8"));
const info = madeUp("real_heart/patient001.json") as Pick<Patient, "card" | "story">;
const patient = {
  id: "patient001", card: info.card, story: info.story, exercise: madeUp("exercise/patient001.json"), rhythm: null, size: { heightCm: 170, weightKg: 70 }, problems: [],
} as Patient;
const healthy = madeUp("exercise/healthy-response.json") as HealthyModel;

let frame: FrameRequestCallback | null;
let now: number;
/** Plays `seconds` of screen frames. */
function play(seconds: number, fps = 20) {
  for (let i = 0; i < seconds * fps && frame; i++) {
    now += 1000 / fps;
    const call = frame;
    frame = null;
    call(now);
  }
}

beforeEach(() => {
  frame = null;
  now = 1000;
  let id = 0;
  vi.stubGlobal("requestAnimationFrame", vi.fn((f: FrameRequestCallback) => ((frame = f), ++id)));
  vi.stubGlobal("cancelAnimationFrame", vi.fn(() => (frame = null)));
});
afterEach(() => vi.unstubAllGlobals());

function ready() {
  const store = createStore();
  store.getState().open(patient, healthy);
  store.getState().start();
  return store;
}

it("has nothing to show before a patient is opened", () => {
  const store = createStore();
  store.getState().start();
  play(2);
  expect(store.getState()).toMatchObject({ snapshot: null, panel: null, history: [] });
  expect(store.getState().read()).toBeNull();
});

it("runs on real elapsed time and gives moving parts every frame", () => {
  const store = ready();
  store.getState().setKmh(8);
  store.getState().setMode("exercise");
  play(10);
  expect(store.getState().read()!.t).toBeCloseTo(9.95, 2); // the first frame only sets the clock
  play(0.05);
  const before = store.getState().read()!.beatPhase;
  play(0.05);
  expect(store.getState().read()!.beatPhase).not.toBe(before);
});

it("keeps about 2 samples a second for the last 5 minutes, for both lines", () => {
  const store = ready();
  play(20);
  expect(store.getState().history.length).toBeGreaterThanOrEqual(39);
  expect(store.getState().history.length).toBeLessThanOrEqual(41);
  play(400);
  const { history } = store.getState();
  expect(history.length).toBeLessThanOrEqual(HISTORY_SECONDS * 2 + 1);
  expect(history.at(-1)!.t - history[0]!.t).toBeCloseTo(HISTORY_SECONDS, 0);
  expect(history.at(-1)!.patient!.bpm).toBeGreaterThan(30);
  expect(history.at(-1)!.healthy!.bpm).toBeGreaterThan(30);
});

it("does not re-render the page on every frame", () => {
  const store = ready();
  const told = vi.fn();
  store.subscribe(told);
  play(10, 60);
  expect(told.mock.calls.length).toBeLessThanOrEqual(21);
});

it("a hidden tab does not make time leap", () => {
  const store = ready();
  play(5);
  const { t } = store.getState().read()!;
  now += 600_000;
  play(0.05);
  expect(store.getState().read()!.t - t).toBeLessThanOrEqual(0.25 + 1e-9);
});

it("stops cleanly, and starting twice runs one clock", () => {
  const store = ready();
  store.getState().start();
  expect(requestAnimationFrame).toHaveBeenCalledTimes(1);
  play(1);
  store.getState().stop();
  expect(cancelAnimationFrame).toHaveBeenCalledTimes(1);
  expect(frame).toBeNull();
  const { t } = store.getState().read()!;
  now += 60_000;
  store.getState().start();
  play(0.05);
  expect(store.getState().read()!.t).toBe(t);
});

it("leaving worst case returns to rest and clears the history", () => {
  const store = ready();
  play(3);
  store.getState().setMode("worst");
  play(20);
  expect(store.getState().snapshot!.stage).toBe("chaos");
  store.getState().setMode("rest");
  expect(store.getState().snapshot).toMatchObject({ t: 0, mode: "rest", stage: "steady" });
  expect(store.getState().history.map((h) => h.t)).toEqual([0]);
});

it("a control shows at once, even with the clock stopped", () => {
  const store = createStore();
  store.getState().open(patient, healthy);
  store.getState().setKmh(14);
  store.getState().setMode("exercise");
  expect(store.getState().snapshot).toMatchObject({ kmh: 14, mode: "exercise", limit: "range" });
  expect(store.getState().panel!.oxygenNeedLMin).toBeGreaterThan(1);
  expect(store.getState().panel!.healthyOutside).toContain("Age 55 is outside the data (22 to 42 for women).");
});

it("another patient starts a new session and keeps the typed person", () => {
  const store = ready();
  store.getState().setPerson({ age: 40, sex: "female" });
  store.getState().setKmh(9);
  store.getState().setMode("worst");
  play(30);
  store.getState().open({ ...patient, id: "patient002", exercise: null }, null);
  expect(store.getState()).toMatchObject({ patientId: "patient002", mode: "rest", kmh: 0, person: { age: 40, sex: "female" } });
  expect(store.getState().snapshot).toMatchObject({ t: 0, patient: null, healthy: null });
  expect(store.getState().history).toHaveLength(1);
});

it("impossible inputs keep the last valid value", () => {
  const store = ready();
  store.getState().setPerson({ age: 200, restBpm: 60 });
  store.getState().setPerson({ age: NaN, restBpm: 300 });
  expect(store.getState().person).toEqual({ age: 55, restBpm: 60, sex: null });
  store.getState().setKmh(NaN);
  expect(store.getState().kmh).toBe(0);
  store.getState().setKmh(99);
  expect(store.getState().kmh).toBe(14);
});

it("never shows a programming error", () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const store = createStore();
  const trap = new Proxy({}, { get() { throw new TypeError("x is not a function"); } });
  store.getState().open(patient, trap as HealthyModel);
  expect(store.getState().healthyProblem).toBe("The healthy comparison was not used. Something went wrong while reading it.");
  expect(log).toHaveBeenCalledOnce();
  log.mockRestore();
});

it("an unusable healthy file leaves the patient running and says why", () => {
  const store = createStore();
  store.getState().open(patient, madeUp("exercise/healthy.json") as HealthyModel);
  expect(store.getState().snapshot!.patient).not.toBeNull();
  expect(store.getState().snapshot!.healthy).toBeNull();
  expect(store.getState().healthyProblem).toMatch(/healthy/i);
});
