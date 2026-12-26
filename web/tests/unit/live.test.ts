import { describe, expect, it } from "vitest";
import { VF_MEASURED } from "../../src/sim/vfShape";
import { EcgLine, type Shut } from "../../src/sim/ecg";
import { ECG_SHUT } from "../../src/sim/ecgShape";
import { deadShare } from "../../src/sim/damage";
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
  it("pumps less whichever artery is shut, and the blood backs up into the lungs", () => {
    const rest = { ...after(60) };
    for (const artery of ["front", "side", "right", "main"] as const) {
      const b = after(60, artery);
      expect(b.efPct).toBeLessThan(rest.efPct - 3);
      expect(b.litresMin).toBeLessThan(rest.litresMin);
      // Where a big share of the wall is lost, the blood backs up behind it. The right artery's vagal answer opens the
      // vessels instead, and shutting the side artery here costs too little to show in the lungs.
      if (artery === "front" || artery === "main") expect(b.lungMmhg).toBeGreaterThan(rest.lungMmhg);
    }
    // What the pulse and the pressure do in the first minutes is the body's answer to the pain, which follows the
    // artery: see "the pain of the attack". Hours later, once that has faded, the pressure is down.
    const late = LiveHeart.ready(MADE_UP);
    late.run(60);
    late.turn("main", true);
    late.run(60);
    late.jump(2 * 3600);
    expect(late.beat.mean).toBeLessThan(rest.mean);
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
    model.jump(40 * 60); // the pain of it takes half an hour to let go
    expect(Math.abs(model.beat.efPct - rest.efPct)).toBeLessThan(1);
    expect(Math.abs(model.beat.mean - rest.mean)).toBeLessThan(1);
  });
  it("with no artery open there is no pump left", () => {
    const b = after(200, "main", "right");
    expect(b.efPct).toBeLessThan(5);
    expect(b.mean).toBeLessThan(65);
    for (const x of [...Object.values(b), ...Object.values(b.air)]) if (typeof x === "number") expect(Number.isFinite(x)).toBe(true);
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

describe("the ECG line, measured from the STAFF III recordings", () => {
  const line = (starved: Partial<Record<Shut, number>>, bpm = 67, stopped = false) => {
    const ecg = new EcgLine(), period = 60 / bpm, out: number[] = [];
    for (let t = 0; t < 6 * period; t += 0.002) {
      ecg.step(0.002, (t % period) / period, period, starved, stopped);
      if (t >= 5 * period) out.push(ecg.mv);
    }
    return { mv: out, lead: ecg.lead };
  };
  it("has one tall wave at the start of each beat, near 1 mV at any pulse", () => {
    for (const bpm of [50, 67, 130]) {
      const mv = line({}, bpm).mv, top = Math.max(...mv), at = mv.indexOf(top) / mv.length;
      // The height is whatever the recordings gave, not a number we chose.
      expect(top).toBeGreaterThan(0.3);
      expect(top).toBeLessThan(2);
      expect(Math.min(at, 1 - at)).toBeLessThan(0.1);
    }
  });
  it("shows each artery in the lead where it was measured, by as much as was measured", () => {
    // 80 ms after the tall wave is where the lift is read; the beat starts at the wave.
    const at = (mv: number[], period = 60 / 67) => mv[Math.round((mv.length * 0.08) / period)]!;
    for (const key of ["front", "right", "side", "main"] as const) {
      const shut = line({ [key]: 1 }), rest = line({});
      expect(shut.lead).toBe(ECG_SHUT[key].lead);
      expect(at(shut.mv) - at(rest.mv)).toBeCloseTo(ECG_SHUT[key].lift, 1);
    }
  });
  it("is flat once the heart has stopped", () => {
    expect(Math.max(...line({ front: 1 }, 67, true).mv.map(Math.abs))).toBe(0);
  });
});

describe("the heart attack as it goes on", () => {
  const sick = () => LiveHeart.ready({ ...MADE_UP, share: { front: 25, right: 15, side: 12 } });

  it("muscle dies on the timetable the dog experiments measured", () => {
    expect(deadShare(10 * 60)).toBe(0);
    expect(deadShare(40 * 60)).toBeCloseTo(0.38, 2);
    expect(deadShare(3 * 3600)).toBeCloseTo(0.57, 2);
    expect(deadShare(6 * 3600)).toBeCloseTo(0.71, 2);
    expect(deadShare(48 * 3600)).toBeCloseTo(0.85, 2);
    for (let m = 1; m < 1440; m *= 1.5) expect(deadShare(m * 90)).toBeGreaterThanOrEqual(deadShare(m * 60));
  });

  it("opening the artery early brings the wall back, opening it late does not", () => {
    const soon = sick(), late = sick();
    for (const [h, wait] of [[soon, 5 * 60], [late, 3 * 3600]] as const) {
      h.turn("front", true);
      h.run(60);
      h.jump(wait - 60);
      h.turn("front", false);
      h.run(120);
      h.jump(40 * 60); // compare them once the pain of it has let go of both
    }
    expect(soon.dead.front).toBe(0);
    expect(late.dead.front).toBeGreaterThan(0.5);
    expect(soon.beat.efPct).toBeGreaterThan(late.beat.efPct + 3);
  });

  it("calls shock when the pressure falls, and not before", () => {
    const h = sick();
    h.run(20);
    expect(h.shock).toBe(false);
    h.turn("main", true);
    h.turn("right", true);
    h.run(60);
    expect(h.shock).toBe(true);
  });

  it("stops beating once its own muscle has no oxygen, and then shows no signs of life", () => {
    const h = sick();
    h.run(20);
    h.turn("main", true);
    h.turn("right", true);
    while (h.stoppedAt === null && h.t < 600) h.run(1);
    expect(h.stoppedAt).not.toBeNull();
    expect(h.stoppedAt! - 20).toBeLessThan(300); // within minutes, as a heart with no blood of its own does
    h.run(300);
    expect(h.beat.bpm).toBe(0);
    expect(h.beat.efPct).toBeLessThan(1);
    expect(h.awake).toBe(false);
    expect(h.beat.air.breathsMin).toBe(0);
  });

  it("loses consciousness before it stops, in that order", () => {
    const h = sick();
    h.run(20);
    h.turn("main", true);
    h.turn("right", true);
    let out: number | null = null;
    while (h.stoppedAt === null && h.t < 600) {
      h.run(1);
      if (!h.awake && out === null) out = h.t;
    }
    expect(out).not.toBeNull();
    expect(out!).toBeLessThan(h.stoppedAt!);
  });

  it("starts again as a heart that was never touched", () => {
    const h = sick();
    h.turn("front", true);
    h.run(60);
    h.jump(4 * 3600);
    const hurt = h.beat.efPct;
    h.restart();
    h.turn("front", false);
    h.run(30);
    expect(h.dead.front).toBe(0);
    expect(h.stoppedAt).toBeNull();
    expect(h.beat.efPct).toBeGreaterThan(hurt + 5);
    expect(h.beat.air.awake).toBe(true);
  });
});

describe("jumping ahead", () => {
  it("lands where running every step lands", () => {
    const slow = LiveHeart.ready(MADE_UP), fast = LiveHeart.ready(MADE_UP);
    for (const h of [slow, fast]) {
      h.turn("front", true);
      h.run(60);
    }
    slow.run(600);
    fast.jump(600);
    expect(fast.t).toBeCloseTo(slow.t, 0);
    expect(fast.beat.efPct).toBeCloseTo(slow.beat.efPct, 0);
    expect(Math.abs(fast.beat.upper - slow.beat.upper)).toBeLessThan(2); // the pain is carried a second at a time, not a millisecond
    expect(fast.dead.front).toBeCloseTo(slow.dead.front, 2);
  });
  it("will not skip past a heart that has stopped", () => {
    const h = LiveHeart.ready({ ...MADE_UP, share: { front: 25, right: 15, side: 12 } });
    h.run(20);
    h.turn("main", true);
    h.turn("right", true);
    while (h.stoppedAt === null && h.t < 600) h.run(1);
    const was = h.t;
    h.jump(3600);
    expect(h.t).toBeLessThan(was + 61);
  });
});

describe("the pain of the attack and what the body does with it", () => {
  const start = () => {
    const h = LiveHeart.ready(MADE_UP);
    h.run(20);
    return { h, was: { bpm: h.beat.bpm, upper: h.beat.upper } };
  };

  it("the front artery brings the sympathetic answer: faster, harder, higher", () => {
    const { h, was } = start();
    h.turn("front", true);
    h.run(120);
    expect(h.surge.sympathetic).toBeGreaterThan(0.9);
    expect(h.surge.vagal).toBe(0);
    expect(h.beat.bpm - was.bpm).toBeGreaterThan(10);
    expect(h.beat.upper - was.upper).toBeGreaterThan(10);
  });

  it("the right artery brings the vagal answer instead: slower and lower", () => {
    const { h, was } = start();
    h.turn("right", true);
    h.run(120);
    expect(h.surge.vagal).toBeGreaterThan(0.9);
    expect(h.surge.sympathetic).toBe(0);
    expect(was.bpm - h.beat.bpm).toBeGreaterThan(10);
    expect(was.upper - h.beat.upper).toBeGreaterThan(15);
  });

  it("both answers can be on at once, and they pull against each other", () => {
    const { h } = start();
    h.turn("front", true);
    h.turn("right", true);
    h.run(120);
    expect(h.surge.sympathetic).toBeGreaterThan(0.9);
    expect(h.surge.vagal).toBeGreaterThan(0.9);
  });

  it("fades over the half hour that follows, leaving the attack itself behind", () => {
    const { h } = start();
    h.turn("front", true);
    h.run(120);
    const hot = h.beat.bpm;
    h.run(60);
    h.jump(40 * 60);
    expect(h.surge.sympathetic).toBeLessThan(0.2);
    expect(h.beat.bpm).toBeLessThan(hot);
    h.jump(80 * 60);
    expect(h.surge.sympathetic).toBeLessThan(0.02);
  });

  it("goes when the attack is undone", () => {
    const { h } = start();
    h.turn("front", true);
    h.run(60);
    h.turn("front", false);
    h.run(60);
    h.jump(60 * 60);
    expect(h.surge.sympathetic).toBeLessThan(0.05);
  });
});

describe("the rhythm breaking", () => {
  const beating = () => {
    const h = LiveHeart.ready(MADE_UP);
    h.run(30);
    return h;
  };

  it("pumps nothing from the moment it breaks, whatever the arteries are doing", () => {
    const h = beating();
    expect(h.beat.litresMin).toBeGreaterThan(3);
    h.breakRhythm();
    expect(h.fibrillatingAt).toBeCloseTo(h.t, 0);
    h.run(20);
    expect(h.beat.bpm).toBe(0);
    expect(h.beat.efPct).toBeLessThan(2);
    expect(h.beat.litresMin).toBeLessThan(0.3);
    expect(h.beat.mean).toBeLessThan(40);
  });

  it("takes the person's consciousness in the seconds the books give, then the heart itself", () => {
    const h = beating();
    h.breakRhythm();
    let out: number | null = null;
    while (h.stoppedAt === null && h.t < 900) {
      h.run(0.5);
      if (!h.awake && out === null) out = h.t - h.fibrillatingAt!;
    }
    // In chaos the pressure does not vanish at once, as it does when the blood simply stops, so consciousness goes a
    // little later than the 4 to 10 s of a dead stop, which oxygen.test.ts checks: in people it is within 10 to 20 s.
    expect(out).toBeGreaterThan(4);
    expect(out).toBeLessThan(20);
    expect(h.stoppedAt! - h.fibrillatingAt!).toBeLessThan(300);
  });

  it("cannot break a heart that has already stopped, and does not skip ahead once it has", () => {
    const h = beating();
    h.breakRhythm();
    while (h.stoppedAt === null && h.t < 900) h.run(1);
    const was = h.t;
    h.breakRhythm();
    h.jump(3600);
    expect(h.t).toBeLessThan(was + 61);
  });

  it("starting again brings the rhythm back", () => {
    const h = beating();
    h.breakRhythm();
    h.run(60);
    h.restart();
    h.run(30);
    expect(h.fibrillatingAt).toBeNull();
    expect(h.beat.bpm).toBeGreaterThan(40);
    expect(h.beat.litresMin).toBeGreaterThan(3);
  });
});

describe("the chaotic line", () => {
  it("quivers at the rate the recordings show, and fades the way they fade", () => {
    const line = new EcgLine();
    const seen: number[] = [];
    let crossings = 0, was = 0;
    for (let k = 0; k < 4000; k++) {
      line.step(0.001, 0, 1, {}, false, true);
      seen.push(line.mv);
      if (was <= 0 && line.mv > 0) crossings += 1;
      was = line.mv;
    }
    // Four seconds of it: the number of times the line comes back up through zero is the rate of the quiver.
    expect(crossings / 4).toBeGreaterThan(VF_MEASURED.hz - 1);
    expect(crossings / 4).toBeLessThan(VF_MEASURED.hz + 1);
    const early = Math.max(...seen) - Math.min(...seen);
    expect(early).toBeGreaterThan(VF_MEASURED.mv * 0.5);
    expect(early).toBeLessThan(VF_MEASURED.mv * 1.2);
    // It is never a repeat of the cycle before it.
    expect(seen.slice(0, 500)).not.toEqual(seen.slice(500, 1000));
    // Two minutes on, it is smaller.
    const late: number[] = [];
    for (let k = 0; k < 124_000; k++) {
      line.step(0.001, 0, 1, {}, false, true);
      if (k > 120_000) late.push(line.mv);
    }
    expect(Math.max(...late) - Math.min(...late)).toBeLessThan(early * 0.6);
  });

  it("goes flat when the heart stops, and starts over when the rhythm comes back", () => {
    const line = new EcgLine();
    line.step(0.001, 0, 1, {}, false, true);
    expect(line.mv).not.toBe(0);
    line.step(0.001, 0, 1, {}, true, true);
    expect(line.mv).toBe(0);
  });
});
