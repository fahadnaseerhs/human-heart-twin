import { readFileSync } from "node:fs";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { beforeEach, expect, it } from "vitest";
import { Figure } from "../../src/body/figure";
import type { SkinnedMesh } from "three";
import type { Snapshot } from "../../src/sim/types";

const patient = { bpm: 120, breathsMin: 30, airLMin: 60, litresMin: 12, efPct: 60, upper: 150, lower: 80 };
const snap = (over: Partial<Snapshot> = {}): Snapshot => ({
  t: 0, mode: "exercise", kmh: 9, patient, healthy: null, limit: null, stage: "steady", beatPhase: 0.35, breathPhase: 0.4,
  resting: null, chaosAt: null, healthyBeatPhase: 0, healthyBreathPhase: 0, ...over,
});

let figure: Figure;
beforeEach(async () => {
  const file = readFileSync("public/body/body.glb");
  figure = new Figure(await new GLTFLoader().parseAsync(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength), ""));
}, 60_000);

const seen = () => {
  const body = figure.points.material.uniforms;
  return {
    glow: figure.glow.material.uniforms.glow!.value as number,
    chestM: body.chestM!.value as number,
    warmth: body.warmth!.value as number,
    groundM: figure.ground.material.uniforms.movedM!.value as number,
    pose: figure.root.getObjectByName("calf_l")!.quaternion.toArray(),
  };
};

it("shows beat, breath, warmth and ground from the snapshot", () => {
  figure.show(snap(), 0.7, false, 720, 1 / 60);
  const first = seen();
  expect(first.glow).toBeCloseTo(1);
  expect(first.warmth).toBeCloseTo(0.5);
  // Two litres over the moving chest, drawn twice as deep.
  expect(first.chestM).toBeGreaterThan(0.02);
  figure.show(snap({ t: 0.1, beatPhase: 0, breathPhase: 0 }), null, false, 720, 1 / 60);
  expect(seen()).toMatchObject({ glow: 0, chestM: 0, warmth: 0 });
  expect(seen().groundM).toBeCloseTo(0.25);
  expect(seen().pose).not.toEqual(first.pose);
}, 60_000);

it("keeps a patient without a simulation still, without breath, beat or warmth", () => {
  figure.show(snap({ patient: null }), 0.9, false, 720, 1 / 60);
  const first = seen();
  expect(first).toMatchObject({ glow: 0, chestM: 0, warmth: 0, groundM: 0 });
  figure.show(snap({ patient: null, t: 1.3 }), 0.9, false, 720, 1 / 60);
  expect(seen()).toEqual(first);
}, 60_000);

it("holds one pose for people who asked for less motion", () => {
  figure.show(snap(), 0.7, true, 720, 1 / 60);
  const first = seen();
  figure.show(snap({ t: 1.3, kmh: 14, beatPhase: 0.7, breathPhase: 0.1 }), 0.7, true, 720, 1 / 60);
  expect(seen()).toEqual(first);
}, 60_000);

it("lights no stopped heart, with or without less motion", () => {
  const stopped = { ...patient, bpm: 0, airLMin: null };
  for (const calm of [true, false]) for (const stage of ["chaos", "stopped"] as const) {
    figure.show(snap({ mode: "worst", stage, patient: stopped }), null, calm, 720, 1 / 60);
    expect(seen().glow).toBe(0);
  }
  figure.show(snap(), null, true, 720, 1 / 60);
  expect(seen().glow).toBeGreaterThan(0);
}, 60_000);

it("can be drawn again after its graphics memory was given back", () => {
  figure.show(snap(), null, false, 720, 1 / 60);
  figure.dispose();
  figure.show(snap(), null, false, 720, 1 / 60);
  const skeleton = (figure.root.getObjectByProperty("isSkinnedMesh", true) as SkinnedMesh).skeleton;
  expect(skeleton.boneTexture).not.toBeNull();
  expect(figure.points.material.uniforms.boneTexture!.value).toBe(skeleton.boneTexture);
}, 60_000);

it("draws half the points only when the frame rate stays under 28", () => {
  const run = (rate: number) => {
    for (let i = 0; i < 100 + rate * 4; i++) figure.show(snap({ kmh: 0 }), null, false, 720, 1 / rate);
    return figure.points.geometry.drawRange.count;
  };
  expect(run(58)).toBe(Infinity);
  expect(run(29)).toBe(Infinity);
  expect(run(20)).toBe(7000);
  // It neither halves again nor jumps back.
  expect(run(20)).toBe(7000);
  expect(run(58)).toBe(7000);
}, 60_000);

it("shows the right pose from the first picture, while other speeds are still being prepared", () => {
  figure.show(snap(), null, false, 720, 1 / 60);
  const first = seen().pose;
  for (let i = 0; i < 100; i++) figure.show(snap(), null, false, 720, 1 / 60);
  seen().pose.forEach((x, i) => expect(x).toBeCloseTo(first[i]!, 6));
}, 60_000);
