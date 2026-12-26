// One beating heart, drawn from the session's snapshot. It has no beat clock: without a new snapshot nothing moves.
import * as T from "three";
import type { HeartData, RhythmData } from "../data/types";
import type { Snapshot } from "../sim/types";
import type { Squeeze } from "./blood";
import { Eye, type Pair } from "./eye";
import {
  BEAT, clamp, ease, FULL_SHAPE, hasStopped, heartTime, isAttack, kickAt, mix, shapeFor, squeezeAt, squeezeStart,
  starvedShare, STOPPED_SHAPE, wrap, type Shape,
} from "./life";
import { makeMaterials, makeUniforms } from "./materials";
import { buildHeart, type HeartModel } from "./model";
import { rhythmFits, RhythmPicture } from "./rhythm";
import { heartSources, type PartSource } from "./sources";
import { Tags } from "./tags";

const RELAX_S = 0.4; // session seconds for the muscle to go slack once pumping stops; assumed

export interface HeartState {
  /** The heart on screen, for example "patient001-attack"; null before the first one. */
  readonly heart: string | null;
  /** Still: no simulation for this patient, no snapshot yet, or the reader asked for less motion. */
  readonly motion: "beating" | "stopped" | "still";
  /** True while the beat is held back because this computer asks for less motion; `allowMotion` lifts it. */
  readonly heldStill: boolean;
  /** One plain sentence for this moment of the beat. */
  readonly moment: string;
  /** Does the drawn size match the numbers? `note` says in one sentence when it does not. */
  readonly shape: { readonly exact: boolean; readonly note: string | null };
  /** The left ventricle's volume as drawn now, in mL. */
  readonly leftMl: number;
  /** "none": there is no computed rhythm to show, so the worst case shows only the stopped pumping. */
  readonly rhythm: "simulated" | "none";
  /** The rhythm frame on screen, or null when none is shown. */
  readonly rhythmFrame: number | null;
  /** Where each drawn part of this heart comes from, ready to show; empty before the first heart. */
  readonly sources: readonly PartSource[];
  readonly squeeze: number;
  /** 400 outside, 45 deepest. */
  readonly near: number;
  /** Turned from the heart's own front, in radians: around, and over. */
  readonly turned: readonly [around: number, over: number];
  /** 0 outside, 1 deepest. */
  readonly depth: number;
  readonly open: number;
  readonly deep: number;
  readonly clear: number;
  readonly focus: "heart" | "artery";
  /** mL carried by the drawn dots through each pipe since this heart opened. */
  readonly passed: Readonly<Record<string, number>>;
  readonly memory: { readonly geometries: number; readonly textures: number };
}
export interface HeartHandle {
  /** Throws when the file is damaged. Nothing is on screen then, and the next `show` starts afresh. */
  show(data: HeartData): void;
  drive(s: Snapshot): void;
  /** Lights one of the 16 wall areas; 0 for none. */
  pick(area: number): void;
  zoomBy(f: number): void;
  /** Back to the whole heart, seen from its front. */
  goHome(): void;
  /** The heart cut open, with the blood in view. */
  goInside(): void;
  /** The reader asked to see the beat although this computer asks for less motion. False takes it back. */
  allowMotion(on: boolean): void;
  setRhythm(r: RhythmData | null): void;
  setVisible(on: boolean): void;
  dispose(): void;
  readonly state: HeartState;
}

function lights(scene: T.Scene, cam: T.Camera) {
  scene.add(new T.HemisphereLight(0xfff3ea, 0x3a3036, 1.5), cam);
  for (const [colour, strength, x, y, z] of [[0xfff0e2, 2.4, 2, 3, 4], [0xffb99c, 1, -4, 1, -2], [0xb9cbe6, 0.9, 3, -2, -4]] as const) {
    const l = new T.DirectionalLight(colour, strength);
    l.position.set(x, y, z);
    cam.add(l);
  }
}

/** The heart as it stood in the last picture. */
interface Pose extends Squeeze {
  t: number;
  shape: Shape;
}

export function createHeart(el: HTMLElement, o: { onReady(id: string): void; onZoomedOut(): void; pageScrolls?: boolean; pair?: Pair }): HeartHandle {
  const ren = new T.WebGLRenderer({ antialias: true, stencil: true, alpha: true });
  ren.setClearColor(0, 0);
  ren.localClippingEnabled = true;
  ren.toneMapping = T.ACESFilmicToneMapping;
  ren.toneMappingExposure = 0.62;
  let sharp = Math.min(devicePixelRatio, 1.5);
  ren.setPixelRatio(sharp);
  el.prepend(ren.domElement);

  const scene = new T.Scene(), plane = new T.Plane(new T.Vector3(0, 0, -1), 1e4);
  const U = makeUniforms(), M = makeMaterials(U, plane), eye = new Eye(el, ren.domElement, o.onZoomedOut, o.pageScrolls, o.pair);
  const lessMotion = matchMedia("(prefers-reduced-motion: reduce)");
  lights(scene, eye.cam);

  let model: HeartModel | null = null, tags: Tags | null = null, announced = true;
  let snap: Snapshot | null = null;
  let pose: Pose = { t: 0, c: 0, a: 0, shape: FULL_SHAPE };
  let slackFrom: Squeeze = { c: 0, a: 0 };
  let motionAllowed = false;
  let motion: HeartState["motion"] = "still";
  let rhythm: { data: RhythmData; picture: RhythmPicture } | null = null, rhythmFrame: number | null = null;

  const calm = () => lessMotion.matches && !motionAllowed;
  const fits = () => rhythm !== null && model !== null && rhythmFits(rhythm.data, model.info);

  /** Reads the snapshot: where the heart is now, and the path it took since the last picture. */
  function follow(h: HeartModel) {
    const { info } = h, before = pose, s = snap;
    let path: (u: number) => Squeeze = () => pose;
    let ms = 0;
    if (s && hasStopped(s)) {
      motion = "stopped";
      const left = s.chaosAt === null || calm() ? 0 : 1 - ease(s.t - s.chaosAt, 0, RELAX_S);
      pose = { t: before.t, c: slackFrom.c * left, a: slackFrom.a * left, shape: STOPPED_SHAPE };
      path = (u) => ({ c: mix(before.c, pose.c, u), a: mix(before.a, pose.a, u) });
    } else if (s?.patient && s.patient.bpm > 0 && !calm()) {
      const shape = shapeFor(info, s.patient, s.mode), t = heartTime(info, s.beatPhase, s.patient.bpm);
      ms = wrap(t - before.t);
      if (motion !== "beating" || ms > BEAT - 50) ms = 0; // starting, or the pulse changed under a waiting beat
      const start = t - ms, was = motion === "beating" ? before.shape : shape;
      path = (u) => {
        const x = start + ms * u, c = squeezeAt(info, x);
        return { c: mix(mix(was.from, shape.from, u), mix(was.to, shape.to, u), c), a: kickAt(info, x) };
      };
      pose = { t, shape, ...path(1) };
      motion = "beating";
    } else {
      motion = "still";
      pose = { t: squeezeStart(info), c: 0, a: 0, shape: FULL_SHAPE };
    }
    h.blood.advance(path, ms, eye.open > 0.05);
  }

  function light(h: HeartModel) {
    rhythmFrame = null;
    if (motion === "stopped" && fits() && snap?.chaosAt != null) {
      const { picture } = rhythm!;
      rhythmFrame = picture.show(calm() ? 0 : snap.t - snap.chaosAt);
      U.waveT.value = picture.texture;
    }
    U.uWave.value = rhythmFrame === null ? 0 : 1;
    U.uBeat.value = motion === "beating" ? 1 : 0;
    U.uT.value = pose.t;
    U.uC.value = eye.squeeze = pose.c;
    U.uK.value = pose.a;
    // With part of the wall still, the rest of it moves as before; together they give the calculated volume.
    const shut = motion === "beating" ? snap?.shut : undefined;
    if (shut && shut.lost > 0) h.feed();
    U.uShut.value.set(shut?.front ?? 0, shut?.right ?? 0, shut?.side ?? 0);
    U.uWall.value = shut ? Math.min(1.1, pose.c / Math.max(0.05, 1 - shut.lost)) : pose.c;
    U.uAttack.value = isAttack(h.info) ? 1 : 0;
    U.uHurt.value = motion === "stopped" ? 1 : starvedShare(h.info, snap?.patient ?? null);
  }

  /** Is the drawn volume falling right now? */
  const squeezing = (h: HeartModel) =>
    motion === "beating" && squeezeAt(h.info, pose.t + 4) - squeezeAt(h.info, pose.t - 4) > 0.003;

  function cut(h: HeartModel) {
    const cutting = eye.open > 0.01;
    M.wall.clippingPlanes = M.artery.clippingPlanes = cutting ? [plane] : [];
    U.uPlane.value.set(plane.normal.x, plane.normal.y, plane.normal.z, cutting ? plane.constant : 1e4);
    U.uOpen.value = ease(eye.open, 0.1, 0.7);
    U.uDeep.value = eye.deep;
    U.uClear.value = eye.clear;
    for (const part of h.cutParts) part.visible = cutting;
    h.cap.position.copy(plane.normal).multiplyScalar(-plane.constant);
    h.cap.lookAt(h.cap.position.clone().add(plane.normal));
    h.wires.visible = U.uDeep.value > 0.01;
    const out = squeezing(h);
    for (const { material, inlet } of h.valves) {
      material.clippingPlanes = [plane];
      material.opacity += ((inlet === out ? 0.8 : 0.06) - material.opacity) * 0.3; // a shut valve is solid
    }
  }

  function frame(ms: number) {
    if (model) {
      follow(model);
      light(model);
    }
    eye.move(ms, plane);
    if (model && tags) {
      cut(model);
      model.blood.draw(pose, eye.open > 0.05, U.uClear.value > 0.02, eye.cam.position);
      tags.place({ cam: eye.cam, plane, near: eye.near, open: eye.open, width: el.clientWidth, height: el.clientHeight }, U);
    }
    ren.render(scene, eye.cam);
    if (model && !announced) {
      announced = true;
      o.onReady(model.info.name);
    }
  }

  function resize() {
    if (!el.clientWidth || !el.clientHeight) return;
    ren.setSize(el.clientWidth, el.clientHeight, false);
    eye.resize(el.clientWidth, el.clientHeight);
    if (model) ren.render(scene, eye.cam); // a new size wipes the canvas; never show it empty
  }
  const watcher = new ResizeObserver(resize);
  watcher.observe(el);
  resize();

  let last = 0, slow = 0, counted = 0;
  const loop = (now: number) => {
    const ms = last ? now - last : 0;
    last = now;
    frame(ms);
    if (!model || ms > 250) return; // loading, or a page that was hidden
    // Too slow for 30 pictures a second? Draw a little less sharply, step by step.
    slow += ms;
    if (++counted < 24) return;
    if (slow / counted > 29 && sharp > 0.8) {
      sharp = Math.max(0.8, sharp * 0.86);
      ren.setPixelRatio(sharp);
      resize();
    }
    slow = counted = 0;
  };
  ren.setAnimationLoop(loop);

  function moment(): string {
    if (!model || motion === "still") return "The heart is drawn still, at its full scan size.";
    if (motion === "stopped") return "The heart no longer pumps.";
    const { info } = model, { t } = pose, up = squeezeAt(info, t + 5) - squeezeAt(info, t - 5);
    if (kickAt(info, t) > 0.08) return "The upper chambers squeeze and top up the lower ones.";
    if (up > 0.004) return "The lower chambers squeeze. Blood leaves for the body and the lungs.";
    if (up < -0.012) return "The lower chambers relax and draw blood in from the upper ones.";
    return squeezeAt(info, t) > 0.6 ? "The outlet valves shut." : "The heart rests. Blood drifts in slowly.";
  }

  function clear() {
    tags?.dispose();
    model?.dispose();
    model = tags = eye.shown = null;
    announced = true;
  }
  /** Forgets the session of the patient who was on screen. */
  function forget() {
    snap = null;
    motion = "still";
    pose = { t: 0, c: 0, a: 0, shape: FULL_SHAPE };
    slackFrom = { c: 0, a: 0 };
    rhythmFrame = null;
  }

  return {
    show(data) {
      const before = model?.info.card.pid ?? null, same = before === data.info.card.pid;
      try {
        const next = buildHeart(data, U, M, plane);
        clear();
        model = next;
        tags = new Tags(el, next);
      } catch (e) {
        clear();
        forget();
        throw e;
      }
      model.use();
      scene.add(model.group);
      eye.shown = { model, tags };
      if (before !== null && !same) forget();
      if (!same) eye.goHome(); // the attack heart of the same patient keeps your place
      announced = false;
    },
    drive(s) {
      if (s.chaosAt !== null && s.chaosAt !== snap?.chaosAt) slackFrom = { c: pose.c, a: pose.a };
      snap = s;
    },
    pick(area) {
      U.uPick.value = area;
    },
    zoomBy: (f) => eye.zoomBy(f),
    goHome: () => eye.goHome(),
    goInside: () => eye.goInside(),
    allowMotion(on) {
      motionAllowed = on;
    },
    setRhythm(r) {
      if (r === (rhythm?.data ?? null)) return;
      rhythm?.picture.texture.dispose();
      U.waveT.value = null;
      rhythm = r && { data: r, picture: new RhythmPicture(r) };
    },
    setVisible(on) {
      last = 0;
      ren.setAnimationLoop(on ? loop : null);
    },
    dispose() {
      ren.setAnimationLoop(null);
      watcher.disconnect();
      eye.dispose();
      clear();
      rhythm?.picture.texture.dispose();
      rhythm = null;
      for (const m of [M.wall, ...M.masks, M.cap, M.artery, M.wire]) m.dispose();
      ren.dispose();
      ren.forceContextLoss(); // browsers allow only a few live contexts
      ren.domElement.remove();
    },
    get state(): HeartState {
      return {
        heart: model?.info.name ?? null, motion, heldStill: calm(), moment: moment(),
        shape: { exact: pose.shape.exact, note: pose.shape.note },
        leftMl: model?.blood.leftMl(pose) ?? 0,
        rhythm: fits() ? "simulated" : "none", rhythmFrame,
        sources: model ? heartSources(model.info, fits()) : [],
        squeeze: pose.c, near: eye.near, turned: eye.turned, depth: clamp(eye.depth), open: eye.open, deep: eye.deep, clear: eye.clear, focus: eye.focus,
        passed: { ...model?.blood.passed },
        memory: { geometries: ren.info.memory.geometries, textures: ren.info.memory.textures },
      };
    },
  };
}
