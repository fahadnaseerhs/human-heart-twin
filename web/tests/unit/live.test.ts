import { describe, expect, it } from "vitest";
import { EcgLine, ST_LIFT_MV } from "../../src/sim/ecg";
import { LiveHeart, type Artery, type LiveInput } from "../../src/sim/live";

// A made-up heart. Its three supply areas push out 90 of the 100 mL; the base of the heart does the rest.
const MADE_UP: LiveInput = { bpm: 67, upper: 120, lower: 80, fullMl: 160, leftMl: 60, rightFullMl: 165, share: { front: 35, right: 30, side: 25 } };
const model = LiveHeart.ready(MADE_UP);
/** The made-up heart after `seconds` with these arteries shut. */
function after(seconds: number, ...shut: Artery[]) {
  model.restart();
  for (const artery of ["main", "front", "side", "right"] as const) model.turn(artery, shut.includes(artery));
  model.run(seconds);
  return model.beat;
}
const total = (h: LiveHeart) => {
  const v = h as unknown as Record<"vl" | "vr" | "va" | "vv" | "pa" | "pv", number>;
  return v.vl + v.vr + v.va + v.vv + v.pa + v.pv;
};

describe("the live heart at rest", () => {
  it("does what was measured, and goes on doing it", () => {
    for (const seconds of [5, 120]) {
      const b = after(seconds);
      expect(Math.abs(b.fullMl - 160)).toBeLessThan(1);
      expect(Math.abs(b.leftMl - 60)).toBeLessThan(1);
      expect(Math.abs(b.upper - 120)).toBeLessThan(1);
      expect(Math.abs(b.lower - 80)).toBeLessThan(1);
      expect(Math.abs(b.bpm - 67)).toBeLessThan(0.5);
      expect(b.litresMin).toBeCloseTo((b.pumpedMl * b.bpm) / 1000, 6);
      expect(model.failedAt).toBeNull();
    }
  });
  it("says so when the measurements do not fit together", () => {
    expect(model.settled).toBe(true);
    // A right side that holds less than the left side pumps out.
    expect(LiveHeart.ready({ ...MADE_UP, rightFullMl: 50 }).settled).toBe(false);
  });
  it("neither makes nor loses blood, also with every artery shut", () => {
    after(0);
    const start = total(model);
    for (const shut of [[], ["front"], ["main", "right"]] as Artery[][]) {
      after(90, ...shut);
      expect(Math.abs(total(model) - start)).toBeLessThan(0.01);
    }
  });
  it("gives the same run every time", () => {
    const one = { ...after(30, "front") };
    expect(after(30, "front")).toEqual(one);
  });
  it("does not depend on the size of the step", () => {
    const one = { ...after(60, "main") };
    model.restart();
    model.turn("main", true);
    for (let i = 0; i < 120_000; i++) model.step(0.0005);
    expect(Math.abs(model.beat.mean - one.mean)).toBeLessThan(3);
    expect(Math.abs(model.beat.efPct - one.efPct)).toBeLessThan(3);
  });
});

describe("shutting arteries", () => {
  it("pumps less, and the nerves answer with a faster pulse", () => {
    const rest = { ...after(60) };
    for (const artery of ["front", "side", "right", "main"] as const) {
      const b = after(60, artery);
      expect(b.efPct).toBeLessThan(rest.efPct - 3);
      expect(b.litresMin).toBeLessThan(rest.litresMin);
      expect(b.mean).toBeLessThan(rest.mean);
      expect(b.bpm).toBeGreaterThan(rest.bpm);
      expect(b.lungMmhg).toBeGreaterThan(rest.lungMmhg);
    }
  });
  it("the nerves hold the pressure up: without them it falls further", () => {
    const held = after(60, "main").mean;
    model.restart();
    (model as unknown as { nerves: boolean }).nerves = false;
    model.turn("main", true);
    model.run(60);
    expect(model.beat.mean).toBeLessThan(held - 3);
  });
  it("the left main is the front and the side artery together", () => {
    const both = { ...after(60, "front", "side") };
    expect(after(60, "main")).toEqual(both);
    expect(after(60, "main", "front")).toEqual(both);
  });
  it("happens over time, not at once", () => {
    const ef = [1, 5, 15, 40].map((s) => after(s, "main").efPct);
    for (let i = 1; i < ef.length; i++) expect(ef[i]!).toBeLessThan(ef[i - 1]!);
  });
  it("comes back when the artery is opened again", () => {
    const rest = { ...after(60) };
    after(60, "front");
    model.turn("front", false);
    model.run(180);
    expect(Math.abs(model.beat.efPct - rest.efPct)).toBeLessThan(1);
    expect(Math.abs(model.beat.mean - rest.mean)).toBeLessThan(1);
  });
  it("with no artery open there is no pump left", () => {
    const b = after(200, "main", "right");
    expect(b.efPct).toBeLessThan(5);
    expect(b.mean).toBeLessThan(65);
    for (const x of Object.values(b)) expect(Number.isFinite(x)).toBe(true);
  });
  it("says when the pump failed, only after ten seconds of very low pressure", () => {
    const weak = LiveHeart.ready({ ...MADE_UP, fullMl: 171, leftMl: 51, rightFullMl: 163, share: { front: 40, right: 40, side: 40 } });
    weak.turn("main", true);
    weak.turn("right", true);
    while (weak.failedAt === null && weak.t < 300) weak.run(1);
    expect(weak.failedAt).toBeGreaterThan(20);
    expect(weak.beat.mean).toBeLessThan(30);
  });
  it("runs far faster than the time it describes", () => {
    const start = performance.now();
    after(60, "front");
    expect(performance.now() - start).toBeLessThan(6000);
  });
});

describe("the ECG line", () => {
  const line = (starved: number, bpm = 67) => {
    const ecg = new EcgLine(), period = 60 / bpm, out: number[] = [];
    for (let t = 0; t < 6 * period; t += 0.002) {
      ecg.step(0.002, (t % period) / period, period, starved);
      if (t >= 5 * period) out.push(ecg.mv);
    }
    return out;
  };
  it("has one tall wave at the start of each beat, near 1 mV at any pulse", () => {
    for (const bpm of [50, 67, 130]) {
      const mv = line(0, bpm), top = Math.max(...mv), at = mv.indexOf(top) / mv.length;
      expect(top).toBeGreaterThan(0.8);
      expect(top).toBeLessThan(1.4);
      expect(Math.min(at, 1 - at)).toBeLessThan(0.05);
    }
  });
  it("lifts between the S and the T wave when a wall has no blood", () => {
    const at = (mv: number[]) => mv[Math.round(mv.length * (50 / 360))]!;
    expect(at(line(1)) - at(line(0))).toBeGreaterThan(ST_LIFT_MV * 0.7);
    expect(at(line(1)) - at(line(0))).toBeLessThan(ST_LIFT_MV * 1.3);
  });
});
