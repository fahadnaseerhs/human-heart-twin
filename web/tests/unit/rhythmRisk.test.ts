import { describe, expect, it } from "vitest";
import { chanceBy, oddsBy, VF_EVER } from "../../src/sim/rhythmRisk";

describe("the chance that the rhythm breaks", () => {
  it("follows the published figures", () => {
    expect(chanceBy(0)).toBe(0);
    expect(chanceBy(3600)).toBeCloseTo(0.3 * VF_EVER, 4); // 30% of the episodes are in the first hour
    expect(chanceBy(2 * 3600)).toBeCloseTo(0.474 * VF_EVER, 4);
    expect(chanceBy(4 * 3600)).toBeCloseTo(0.031, 4); // 3.1% of everyone, within 4 hours
    expect(chanceBy(48 * 3600)).toBeCloseTo(VF_EVER, 4);
    expect(chanceBy(100 * 3600)).toBeCloseTo(VF_EVER, 4);
  });
  it("only ever grows", () => {
    for (let s = 1; s < 200000; s *= 1.3) expect(chanceBy(s * 1.3)).toBeGreaterThanOrEqual(chanceBy(s));
  });
  it("says it in words", () => {
    expect(oddsBy(0)).toBe("under 1 in 2000 so far");
    expect(oddsBy(3600)).toBe("about 1 in 90 so far");
    expect(oddsBy(48 * 3600)).toBe("about 1 in 27 so far");
  });
});
