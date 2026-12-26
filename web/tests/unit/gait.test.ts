import { readFileSync } from "node:fs";
import type { SkinnedMesh } from "three";
import { Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { beforeAll, describe, expect, it } from "vitest";
import {
  breathLitres, CHEST_DRAWN, chestFill, DRAWING_NOTES, gait, heartGlow, nextMotion, startMotion, strideM, warmth, type Motion,
} from "../../src/body/gait";
import { chestArea, samplePoints } from "../../src/body/points";
import { Walker } from "../../src/body/walker";
import type { Reading, Snapshot } from "../../src/sim/types";

const speeds = Array.from({ length: 201 }, (_, i) => i / 10);
const reading: Reading = { bpm: 120, breathsMin: 30, airLMin: 60, litresMin: 12, efPct: 60, upper: 150, lower: 80 };
const snap = (over: Partial<Snapshot> = {}): Snapshot => ({
  t: 0, mode: "exercise", kmh: 9, patient: reading, healthy: null, limit: null, stage: "steady", beatPhase: 0, breathPhase: 0,
  resting: null, chaosAt: null, healthyBeatPhase: 0, healthyBreathPhase: 0, ...over,
});
/** Runs the motion forward with made-up snapshots at 20 frames a second. */
const run = (from: Motion, seconds: number, over: Partial<Snapshot>) => {
  let m = from;
  for (let i = 1; i <= Math.round(seconds * 20); i++) m = nextMotion(m, snap({ t: from.t + i / 20, ...over }));
  return m;
};

describe("gait", () => {
  it("weights always add to 1", () => {
    for (const v of [...speeds, -3, 40, NaN]) {
      const g = gait(v);
      expect(g.idle + g.walk + g.jog + g.sprint).toBeCloseTo(1, 10);
      expect(Math.min(g.idle, g.walk, g.jog, g.sprint)).toBeGreaterThanOrEqual(0);
    }
  });
  it("0 km/h is fully idle", () => expect(gait(0)).toEqual({ idle: 1, walk: 0, jog: 0, sprint: 0, stepsPerMin: 0 }));
  it("steps per minute never falls as speed rises", () => {
    for (let i = 1; i < speeds.length; i++) {
      expect(gait(speeds[i]!).stepsPerMin).toBeGreaterThanOrEqual(gait(speeds[i - 1]!).stepsPerMin);
    }
  });
  it("4 km/h is mostly walk, 9 km/h mostly jog, 14 km/h has sprint", () => {
    expect(gait(4).walk).toBeGreaterThan(0.5);
    expect(gait(9).jog).toBeGreaterThan(0.5);
    expect(gait(14).sprint).toBeGreaterThan(0.2);
  });
  it("gives the published step rates at the published speeds", () => {
    expect(gait(2.5 * 1.609344).stepsPerMin).toBeCloseTo(105.8, 5);
    expect(gait(4 * 1.609344).stepsPerMin).toBeCloseTo(129, 5);
    expect(gait(3.89 * 3.6).stepsPerMin).toBeCloseTo(1.509 * 120, 5);
  });
  it("stride length times strides is the speed", () => {
    for (const v of speeds.slice(1)) expect((strideM(v) * gait(v).stepsPerMin * 60) / 2 / 1000).toBeCloseTo(v, 10);
  });
});

describe("motion", () => {
  it("moves the ground exactly as far as the speed says", () => {
    const m = run(startMotion(snap()), 10, {});
    expect(m.groundM).toBeCloseTo((9 / 3.6) * 10, 6);
    expect(m.strides).toBeCloseTo((gait(9).stepsPerMin / 120) * 10, 6);
  });
  it("does not move when time does not", () => {
    const m = startMotion(snap());
    expect(nextMotion(m, snap())).toEqual(m);
  });
  it("reaches a new speed smoothly", () => {
    const start = startMotion(snap({ kmh: 5 }));
    const m = nextMotion(start, snap({ kmh: 14, t: 0.05 }));
    expect(m.kmh).toBeGreaterThan(5);
    expect(m.kmh).toBeLessThan(6);
    expect(run(start, 3, { kmh: 14 }).kmh).toBe(14);
  });
  it("stands still for a patient without a simulation", () => {
    const m = run(startMotion(snap({ patient: null })), 5, { patient: null });
    expect([m.kmh, m.groundM, m.strides]).toEqual([0, 0, 0]);
  });
  it("follows the session's speed in every stage, with no slowing of its own", () => {
    for (const stage of ["steady", "starved", "chaos", "stopped"] as const) {
      expect(run(startMotion(snap()), 4, { mode: "worst", stage }).kmh).toBe(9);
    }
  });
  it("dims over 4 s from chaos on, and not before", () => {
    expect(run(startMotion(snap()), 10, { mode: "worst", stage: "starved" }).light).toBe(1);
    const chaos = (seconds: number) => run(startMotion(snap()), seconds, { mode: "worst", stage: "chaos", kmh: 0 }).light;
    expect(chaos(2)).toBeCloseTo(0.65, 5);
    expect(chaos(3.9)).toBeGreaterThan(0.3);
    expect(chaos(4.05)).toBeCloseTo(0.3, 5);
  });
  it("lets the chest sink back to rest when the air is not known or breathing stops", () => {
    const full = startMotion(snap({ breathPhase: 0.4 }));
    expect(full.chestL).toBe(2);
    for (const patient of [{ ...reading, airLMin: null }, { ...reading, airLMin: 0, breathsMin: 0 }]) {
      const soon = nextMotion(full, snap({ t: 0.05, breathPhase: 0.4, patient }));
      expect(soon.chestL).toBeGreaterThan(1.5);
      expect(soon.chestL).toBeLessThan(2);
      const later = run(full, 2, { breathPhase: 0.4, patient });
      expect(later.chestL).toBe(0);
    }
  });
  it("starts afresh when the session clock goes back", () => {
    const m = run(startMotion(snap()), 5, { mode: "worst", stage: "stopped" });
    expect(nextMotion(m, snap({ t: 0, kmh: 5 }))).toEqual(startMotion(snap({ kmh: 5 })));
  });
});

describe("breath, beat and warmth", () => {
  it("follows the air in each breath, and claims none without it", () => {
    expect(breathLitres(reading)).toBe(2);
    expect(breathLitres({ ...reading, airLMin: null })).toBe(0);
    expect(breathLitres({ ...reading, breathsMin: 0 })).toBe(0);
    expect(breathLitres(null)).toBe(0);
  });
  it("is empty as a breath starts, full at its top, and joins up", () => {
    expect([chestFill(0), chestFill(0.4), chestFill(1)]).toEqual([0, 1, 0]);
    expect(chestFill(0.2)).toBeCloseTo(0.5);
  });
  it("glows brightest as the squeeze ends, once a beat", () => {
    const all = Array.from({ length: 101 }, (_, i) => heartGlow(i / 100));
    expect(all.indexOf(Math.max(...all))).toBe(35);
    expect([heartGlow(0), heartGlow(1)]).toEqual([0, 0]);
  });
  it("warms from 40% of peak pulse to the peak, and not at all without a value", () => {
    expect([warmth(null), warmth(NaN), warmth(0.4), warmth(0.7), warmth(1), warmth(1.2)].map((x) => +x.toFixed(6))).toEqual([0, 0, 0, 0.5, 1, 1]);
  });
});

it("tells the viewer what is drawn and not measured", () => {
  expect(CHEST_DRAWN).toBe(2);
  expect(DRAWING_NOTES).toContain("Chest movement is drawn twice as deep as the air breathed.");
  expect(DRAWING_NOTES).toContain("Lines on the ground are 1 metre apart.");
  for (const note of DRAWING_NOTES) expect(note).toMatch(/^[A-Z].*\.$/);
});

describe("the real body file", () => {
  let mesh: SkinnedMesh;
  let walker: Walker;
  beforeAll(async () => {
    const file = readFileSync("public/body/body.glb");
    const gltf = await new GLTFLoader().parseAsync(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength), "");
    mesh = gltf.scene.getObjectByProperty("isSkinnedMesh", true) as SkinnedMesh;
    walker = new Walker(gltf.scene, mesh, gltf.animations);
  });

  /** Follows every vertex of a foot through a stride, as drawn, and reads how the one lowest on the ground slides. */
  const slide = (kmh: number) => {
    const at = new Vector3();
    const steps = 240;
    const stride = strideM(kmh);
    const joints = mesh.geometry.attributes.skinIndex!;
    const weights = mesh.geometry.attributes.skinWeight!;
    const speeds: number[] = [];
    let down = 0;
    let lowest = Infinity;
    for (const side of ["l", "r"]) {
      const foot = ["foot", "ball"].map((b) => mesh.skeleton.bones.findIndex((x) => x.name === `${b}_${side}`));
      const own: number[] = [];
      for (let v = 0; v < joints.count; v++) if (foot.includes(joints.getX(v)) && weights.getX(v) > 0.5) own.push(v);
      const frame = (i: number) => {
        walker.pose(kmh, i / steps);
        mesh.parent!.updateMatrixWorld(true);
        return own.map((v) => mesh.getVertexPosition(v, at).clone());
      };
      let before = frame(0);
      for (let i = 1; i <= steps; i++) {
        const now = frame(i);
        let low = 0;
        now.forEach((p, k) => { if (p.y + before[k]!.y < now[low]!.y + before[low]!.y) low = k; });
        lowest = Math.min(lowest, now[low]!.y);
        if (now[low]!.y < 0.004 && before[low]!.y < 0.004) {
          down++;
          // Ground moves back by stride/steps in this time; the share of the ground speed the foot slides at.
          speeds.push(Math.hypot(now[low]!.z - before[low]!.z + stride / steps, now[low]!.x - before[low]!.x) / (stride / steps));
        }
        before = now;
      }
    }
    return {
      mean: speeds.reduce((a, b) => a + b, 0) / speeds.length,
      contact: down / steps / 2,
      lowest,
    };
  };

  it("keeps the foot on the ground from sliding", () => {
    const all = [1, 2, 4, 5, 6.5, 7.6, 7.3, 8.05, 9, 11.1, 14, 16, 20].map((kmh) => ({ kmh, ...slide(kmh) }));
    for (const s of all) {
      // 6% is a guard set from what was measured, not a target: most speeds slide 1.5 to 2.8% of the ground's speed,
      // and the worst, 7.3 km/h where walking turns into running, 5.01%.
      expect(s.mean, `mean slide at ${s.kmh} km/h`).toBeLessThan(0.06);
      expect(s.contact).toBeGreaterThan(0.2);
      expect(s.lowest).toBeGreaterThan(-0.01);
    }
  }, 90_000);

  it("holds one pose when idle", () => {
    const bone = mesh.skeleton.bones.find((b) => b.name === "spine_02")!;
    walker.pose(0, 0.1);
    const first = bone.quaternion.toArray();
    walker.pose(0, 0.6);
    expect(bone.quaternion.toArray()).toEqual(first);
  });

  it("samples soft points on the skin that follow the skeleton", () => {
    const points = samplePoints(mesh, 14_000);
    expect(points.attributes.position!.count).toBe(14_000);
    const w = points.attributes.skinWeight!;
    for (let i = 0; i < w.count; i += 97) expect(w.getX(i) + w.getY(i) + w.getZ(i) + w.getW(i)).toBeCloseTo(1, 4);
    points.computeBoundingBox();
    mesh.geometry.computeBoundingBox();
    expect(mesh.geometry.boundingBox!.clone().expandByScalar(1e-4).containsBox(points.boundingBox!)).toBe(true);
  });

  it("finds a human-sized area of moving chest", () => {
    expect(chestArea(mesh)).toBeGreaterThan(0.05);
    expect(chestArea(mesh)).toBeLessThan(0.3);
  });
});
