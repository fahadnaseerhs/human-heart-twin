import { describe, expect, it } from "vitest";
import { oxygenIn, Oxygen, pressureOf, REST_BREATHS } from "../../src/sim/oxygen";

/** Runs the oxygen equations for `seconds` with this blood flow and pressure. */
function after(seconds: number, litresMin: number, meanMmhg = 93, lungVein = 10, o = new Oxygen()) {
  for (let n = Math.round(seconds / 0.01); n > 0; n--) o.step(0.01, litresMin, meanMmhg, lungVein);
  return o;
}

describe("oxygen in the blood", () => {
  it("follows the published curve", () => {
    expect(oxygenIn(100)).toBeCloseTo(0.198, 2); // about 20 mL in every 100 mL of blood
    expect(oxygenIn(40)).toBeCloseTo(0.15, 1);
    expect(oxygenIn(0)).toBe(0);
    for (const p of [10, 40, 60, 100, 300]) expect(pressureOf(oxygenIn(p))).toBeCloseTo(p, 1);
    for (let p = 1; p < 200; p += 7) expect(oxygenIn(p + 1)).toBeGreaterThan(oxygenIn(p));
  });
});

describe("a body at rest", () => {
  const rest = after(400, 5);
  it("holds normal values and breathes its resting rate", () => {
    const b = rest.breath;
    expect(b.lungMmhg).toBeGreaterThan(95);
    expect(b.lungMmhg).toBeLessThan(115);
    expect(b.saturation).toBeGreaterThan(94);
    expect(b.saturation).toBeLessThanOrEqual(100);
    expect(b.breathsMin).toBeCloseTo(REST_BREATHS, 0);
    expect(b.brainLMin).toBeCloseTo(0.75, 1);
    expect(b.brainMmhg).toBeGreaterThan(28);
    expect(b.awake).toBe(true);
  });
});

describe("when the heart pumps too little", () => {
  const rest = after(400, 5);
  it("the brain goes short, although the oxygen in the blood itself holds up", () => {
    const weak = after(120, 1.2, 40);
    // With little blood passing the lungs, the oxygen pressure there stays high; the harm is in what reaches the brain.
    expect(weak.breath.brainLMin).toBeLessThan(0.55);
    expect(weak.breath.brainMmhg).toBeLessThan(28);
    expect(weak.breath.saturation).toBeGreaterThan(90);
    expect(weak.breath.awake).toBe(true);
  });
  it("water in the lungs is what drops the oxygen and speeds up the breathing", () => {
    const wet = after(180, 3, 70, 32);
    expect(wet.breath.saturation).toBeLessThan(90);
    expect(wet.breath.bloodMmhg).toBeLessThan(rest.breath.bloodMmhg - 10);
    expect(wet.breath.breathsMin).toBeGreaterThan(REST_BREATHS + 2);
    expect(after(180, 3, 70, 17).breath.saturation).toBeGreaterThan(94); // dry lungs at the same flow
  });
  it("the brain holds its flow while the pressure is still high enough", () => {
    expect(after(30, 4, 70).breath.brainLMin).toBeCloseTo(0.75, 1);
    expect(after(30, 4, 30).breath.brainLMin).toBeCloseTo(0.375, 2);
  });
  it("with no blood flow the person loses consciousness in the seconds the books give", () => {
    const stopped = after(400, 5);
    let gone = 0;
    for (; gone < 60; gone += 0.1) {
      after(0.1, 0, 0, 10, stopped);
      if (!stopped.breath.awake) break;
    }
    expect(gone).toBeGreaterThan(4);
    expect(gone).toBeLessThan(10);
  });
  it("comes back when the heart pumps again", () => {
    const o = after(90, 1.5, 45, 30);
    after(300, 5, 93, 10, o);
    expect(o.breath.saturation).toBeGreaterThan(94);
    expect(o.breath.breathsMin).toBeCloseTo(REST_BREATHS, 0);
    expect(o.breath.awake).toBe(true);
    expect(o.breath.brainMmhg).toBeGreaterThan(28);
  });
});
