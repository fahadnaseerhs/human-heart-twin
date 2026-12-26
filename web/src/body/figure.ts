// Everything of the body that is drawn, and the one place where a snapshot becomes a picture.
import {
  Mesh, MeshBasicMaterial, PlaneGeometry, Points, Vector3, type AnimationClip, type Bone,
  type BufferGeometry, type Group, type Material, type Object3D, type ShaderMaterial, type SkinnedMesh,
} from "three";
import type { Snapshot } from "../sim/types";
import {
  CHEST_DRAWN, heartGlow, nextMotion, startMotion, warmth, type Motion,
} from "./gait";
import { glowMaterial, groundMaterial, pointsMaterial } from "./look";
import { chestArea, samplePoints } from "./points";
import { Walker } from "./walker";

const POINTS = 14_000;
const TOP_KMH = 20;
/** Seconds of drawing over which the frame rate is judged. */
const JUDGE_S = 3;
/** A little under 30, so a screen that runs at 30 is not taken for a slow machine. */
const SLOW_FPS = 28;
/** The steady heart light for people who asked for less motion. */
const CALM_GLOW = 0.6;

export class Figure {
  readonly root: Object3D;
  readonly points: Points<BufferGeometry, ShaderMaterial>;
  readonly glow = new Mesh(new PlaneGeometry(2, 2), glowMaterial());
  readonly ground = new Mesh(new PlaneGeometry(1, 4.8), groundMaterial());
  readonly tall: number;
  readonly centre = new Vector3();
  private readonly hidden: SkinnedMesh<BufferGeometry, Material>;
  private readonly look = pointsMaterial();
  private readonly walker: Walker;
  private readonly chest: Bone;
  /** The heart's place in the space of the chest bone. */
  private readonly heart: Vector3;
  private readonly chestM2: number;
  private motion: Motion | null = null;
  private pace = { seconds: 0, pictures: 0, halved: false };
  private ready = false;

  constructor(file: { scene: Group; animations: AnimationClip[] }) {
    this.root = file.scene;
    const mesh = this.root.getObjectByProperty("isSkinnedMesh", true) as SkinnedMesh;
    mesh.geometry.computeBoundingBox();
    this.tall = mesh.geometry.boundingBox!.max.y;
    this.chestM2 = chestArea(mesh);
    // The heart lies behind the lower half of the breastbone, a little to the left (75% of this body's height).
    this.heart = new Vector3(0.02, 0.75 * this.tall, 0.045);
    this.look.uniforms.heart!.value.copy(this.heart);
    const chest = mesh.skeleton.bones.findIndex((b) => b.name === "spine_03");
    this.chest = mesh.skeleton.bones[chest]!;
    this.heart.applyMatrix4(mesh.skeleton.boneInverses[chest]!);
    this.points = new Points(samplePoints(mesh, POINTS), this.look);
    this.walker = new Walker(this.root, mesh, file.animations);
    // Frame the standing figure, including the offset of the pose from the file origin.
    this.walker.pose(0, 0);
    this.root.updateMatrixWorld(true);
    this.root.getObjectByName("pelvis")!.getWorldPosition(this.centre);
    this.centre.y = this.tall / 2;
    // The solid body is never seen; it only hides the points behind it.
    this.hidden = mesh as SkinnedMesh<BufferGeometry, Material>;
    this.hidden.material = new MeshBasicMaterial({ colorWrite: false });
    mesh.renderOrder = -1;
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.renderOrder = -2;
    this.glow.renderOrder = 2;
    for (const part of [mesh, this.points, this.glow]) part.frustumCulled = false;
  }

  /**
   * Shows one snapshot. `calm` is for people who asked for less motion: one standing pose, and nothing moves or pulses.
   * `passed` is the seconds since the last picture; it only judges the frame rate.
   */
  show(now: Snapshot, effort: number | null, calm: boolean, pixelsHigh: number, passed: number) {
    const { patient } = now;
    const m = (this.motion = calm || !this.motion ? startMotion(now) : nextMotion(this.motion, now));
    // Before the pose: working out a speed moves the bones.
    this.ready ||= this.walker.warm(TOP_KMH);
    this.walker.pose(calm ? 0 : m.kmh, m.strides);
    this.root.updateMatrixWorld(true);
    this.glow.position.copy(this.heart).applyMatrix4(this.chest.matrixWorld);

    const beating = patient !== null && patient.bpm > 0;
    const shine = !beating ? 0 : calm ? CALM_GLOW : heartGlow(now.beatPhase);
    const { skeleton } = this.hidden;
    if (!skeleton.boneTexture) skeleton.computeBoneTexture();
    const u = this.look.uniforms;
    u.boneTexture!.value = skeleton.boneTexture;
    u.chestM!.value = calm ? 0 : (m.chestL * CHEST_DRAWN) / 1000 / this.chestM2;
    u.warmth!.value = patient ? warmth(effort) : 0;
    u.light!.value = m.light;
    u.glow!.value = shine;
    u.viewHeight!.value = pixelsHigh;
    this.glow.material.uniforms.glow!.value = shine;
    this.ground.material.uniforms.movedM!.value = calm ? 0 : m.groundM % 1;
    this.ground.material.uniforms.light!.value = m.light;
    this.keepPace(passed);
  }

  /** Half the points, each larger, when this machine cannot keep SLOW_FPS pictures a second. */
  private keepPace(passed: number) {
    const p = this.pace;
    if (this.ready && !p.halved && passed < 0.5) {
      p.seconds += passed;
      p.pictures++;
      if (p.seconds < JUDGE_S) return;
      if (p.pictures / p.seconds < SLOW_FPS) {
        p.halved = true;
        this.points.geometry.setDrawRange(0, POINTS / 2);
        this.look.uniforms.sizeM!.value *= Math.SQRT2;
      }
      p.seconds = p.pictures = 0;
    }
  }

  /** Gives back the graphics memory. Showing a picture again takes it anew. */
  dispose() {
    this.hidden.skeleton.dispose();
    for (const part of [this.hidden, this.points, this.glow, this.ground]) {
      part.geometry.dispose();
      part.material.dispose();
    }
  }
}
