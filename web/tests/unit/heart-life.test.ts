import { describe, expect, it } from "vitest";
import type { HeartInfo } from "../../src/data/types";
import { frameAt } from "../../src/heart/rhythm";
import { chaosSince, heartTime, shapeFor, squeezeAt, squeezeStart, starvedShare } from "../../src/heart/life";
import { heartSources } from "../../src/heart/sources";
import type { Reading, Snapshot } from "../../src/sim/types";

// A made-up heart: full 150 mL, squeezed 90 mL. Its beat rises to fully squeezed in 300 ms and falls again.
const beat = Array.from({ length: 90 }, (_, i) => (i < 4 ? (4 - i) * 0.02 : i <= 34 ? (i - 4) / 30 : Math.max(0.08, 1 - (i - 34) / 30)));
const heart = (name = "patient001", stroke = 60) => ({
  name, beat, step: 10, ventClock: 209.6, atrialSignal: 66.2,
  card: { measured: { lv_edv_ml: 150, lv_sv_ml: 60 } },
  pipes: [{ name: "Aorta", ml: { SX: stroke } }],
}) as unknown as HeartInfo;
const withChecks = (name: string, checks: object) => ({ ...heart(name), checks }) as HeartInfo;
const reading = (fullMl: number, leftMl: number, bpm = 67): Reading => ({
  bpm, breathsMin: 14, airLMin: 8, litresMin: ((fullMl - leftMl) * bpm) / 1000, efPct: (100 * (fullMl - leftMl)) / fullMl, upper: 120, lower: 80,
});

describe("heart time", () => {
  it("starts the squeeze at beat phase 0, with the heart full", () => {
    for (const bpm of [30, 67, 135, 220]) {
      expect(heartTime(heart(), 0, bpm)).toBeCloseTo(squeezeStart(heart()), 6);
      expect(squeezeAt(heart(), heartTime(heart(), 0, bpm))).toBeCloseTo(0, 6);
    }
  });
  it("runs through the whole beat once, forwards and without jumps, at any pulse", () => {
    for (const bpm of [30, 67, 135, 220]) {
      let gone = 0, last = heartTime(heart(), 0, bpm);
      for (let i = 1; i <= 1000; i++) {
        const t = heartTime(heart(), i / 1000, bpm), step = (t - last + 900) % 900;
        expect(step).toBeGreaterThan(0);
        expect(step).toBeLessThan(5);
        gone += step;
        last = t;
      }
      expect(gone).toBeCloseTo(900, 3);
    }
  });
  it("shortens the resting part more than the squeeze when the pulse rises", () => {
    const share = (bpm: number) => Array.from({ length: 1000 }, (_, i) => (heartTime(heart(), i / 1000, bpm) - 209.6 + 960) % 900 < 400).filter(Boolean).length;
    expect(share(150)).toBeGreaterThan(share(60) * 1.3);
  });
});

describe("shape", () => {
  it("is exactly the two scanned shapes at rest", () => {
    expect(shapeFor(heart(), reading(150, 90), "rest")).toEqual({ from: expect.closeTo(0, 9), to: expect.closeTo(1, 9), exact: true, note: null });
  });
  it("goes part of the way for a smaller beat between the two shapes", () => {
    const s = shapeFor(heart(), reading(144, 102), "exercise");
    expect([s.from, s.to]).toEqual([expect.closeTo(0.1, 6), expect.closeTo(0.8, 6)]);
    expect(s.exact).toBe(true);
  });
  it("stops at the scanned shapes and says so when the numbers go past them", () => {
    const s = shapeFor(heart(), reading(160, 80), "exercise");
    expect([s.from, s.to, s.exact]).toEqual([0, 1, false]);
    expect(s.note).toBe("The numbers say this heart fills to 160 mL and squeezes to 80 mL. The drawn shapes cover 90 to 150 mL, so the picture stops there.");
  });
  it("ignores a difference smaller than the whole mL on the page", () => {
    expect(shapeFor(heart(), reading(150.6, 89.6), "rest").exact).toBe(true);
  });
  it("says so when the heart on screen is not the one the numbers are about", () => {
    expect(shapeFor(heart(), reading(150, 110), "attack").note).toMatch(/before the heart attack/);
    expect(shapeFor(heart("patient001-attack", 40), reading(150, 90), "rest").exact).toBe(false);
  });
  it("does not beat without blood flow", () => {
    const s = shapeFor(heart(), { ...reading(150, 90), litresMin: 0 }, "rest");
    expect([s.from, s.to, s.exact]).toEqual([0, 0, false]);
  });
});

it("the starved wall darkens in step with the lost pumping", () => {
  const h = heart("patient001-attack", 40);
  expect(starvedShare(h, reading(150, 90))).toBeCloseTo(0, 9);
  expect(starvedShare(h, reading(150, 100))).toBeCloseTo(0.5, 6);
  expect(starvedShare(h, reading(150, 110))).toBe(1);
  expect(starvedShare(h, reading(160, 80))).toBe(0);
});

it("the rhythm plays through once and then repeats its last part", () => {
  const info = { version: 1 as const, frames: 9, ms_per_frame: 100, dim: [1, 1, 1] as [number, number, number], lo: [0, 0, 0] as [number, number, number], hi: [1, 1, 1] as [number, number, number], loop_from: 6 };
  expect([0, 0.85, 0.95, 1.05, 1.15, 1.25].map((s) => frameAt(info, s))).toEqual([0, 8, 6, 7, 8, 6]);
});

it("says what is this patient's, what is borrowed and what is simulated", () => {
  const rest = heartSources(withChecks("patient001", { wall: { mean_abs_mm: 0.26 } }), false);
  const origin = (list: typeof rest, part: string) => list.find((s) => s.part === part)?.origin;
  expect(origin(rest, "Lower chambers and left wall")).toBe("patient");
  expect(rest[0]!.text).toContain("within 0.3 mm");
  expect(origin(rest, "Arteries on the heart")).toBe("reference");
  expect(origin(rest, "Squeezing")).toBe("patient");
  const attack = heartSources(withChecks("patient001-attack", {}), true);
  expect(origin(attack, "Squeezing")).toBe("simulated");
  expect([origin(rest, "Chaotic rhythm"), origin(attack, "Chaotic rhythm")]).toEqual([undefined, "simulated"]);
  expect(rest.find((s) => s.part === "Blood in the chambers")!.text).toContain("A few dots are moved now and then to keep the amounts right");
  expect(attack.find((s) => s.part === "Chaotic rhythm")!.text).toContain("its last part is replayed");
  expect(origin(rest, "Label for the AI's answer")).toBeUndefined();
  expect(attack.map((s) => s.text).join()).not.toMatch(/undefined|NaN/);
});

describe("when the chaos began", () => {
  const at = (t: number, stage: Snapshot["stage"]) => ({ t, stage }) as Snapshot;
  it("is the session time at which this view saw it begin", () => {
    const began = chaosSince(null, at(12, "starved"), at(12.02, "chaos"));
    expect(began).toEqual({ at: 12.02 });
    expect(chaosSince(began, at(51, "chaos"), at(52.1, "stopped"))).toBe(began);
    expect(chaosSince(began, at(52, "stopped"), at(0, "steady"))).toBeNull();
  });
  it("is unknown to a view that was not looking", () => {
    expect(chaosSince(null, null, at(30, "chaos"))).toEqual({ at: null });
    expect(chaosSince(null, at(5, "starved"), at(30, "chaos"))).toEqual({ at: null });
  });
  it("is not carried over when the session started again unseen", () => {
    expect(chaosSince({ at: 40 }, at(60, "stopped"), at(20, "chaos"))).toEqual({ at: null });
  });
});
