// Poses the skeleton at any speed, with the feet moving with the ground while they are down.
//
// The four recorded movements have strides of their own, so played at another speed the feet would slide. Here the
// movements are mixed, then each foot is given a new path: while down it goes back exactly as fast as the ground, turning
// over heel and toe as recorded; while up it is carried smoothly to its next landing. Thigh and shin are then bent to
// reach the foot. The recorded runs are long leaps, so their timing is stretched too: each foot stays down for the share
// of the stride measured in real runners at that speed.
import { Matrix4, Quaternion, Vector3, type AnimationClip, type Bone, type Object3D, type SkinnedMesh } from "three";
import { gait, runningContact, strideM } from "./gait";

const SAMPLES = 96;
const NAMES = ["idle", "walk", "jog", "sprint"] as const;
/** A foot counts as down when its lowest point is this close to its lowest height in the stride, and it is moving back. */
const DOWN_M = 0.03;
/** The lowest points of the sole share the load over this height, so contact rolls instead of jumping. */
const SOFT_M = 0.0015;
/** How high the foot clears the ground by the middle of its swing, at least. */
const CLEAR_M = 0.025;
/** The leg is never pulled fully straight. */
const REACH = 0.995;

/** Foot paths are worked out at speeds this far apart, when first needed, and mixed in between. */
const GRID_KMH = 0.25;

interface Placed {
  p: Vector3;
  q: Quaternion;
}
const placed = (): Placed => ({ p: new Vector3(), q: new Quaternion() });

interface Leg {
  bones: [Bone, Bone, Bone, Bone];
  /** Sole points of the foot and of the toes, in the space of their own bone. */
  sole: [Vector3[], Vector3[]];
  long: number;
}

/** How far the foot is moved from the recorded path at each sample. */
interface Path {
  x: Float64Array;
  y: Float64Array;
  z: Float64Array;
}

const wrap = (i: number) => ((i % SAMPLES) + SAMPLES) % SAMPLES;
const read = (values: Float64Array, phase: number) => {
  const at = (phase - Math.floor(phase)) * SAMPLES;
  const i = Math.floor(at);
  return values[wrap(i)]! * (1 - at + i) + values[wrap(i + 1)]! * (at - i);
};

/** The curve from value a with slope m to value b with slope n, at u from 0 to 1. */
const bend = (a: number, m: number, b: number, n: number, u: number) =>
  a * (1 + 2 * u) * (1 - u) ** 2 + m * u * (1 - u) ** 2 + b * u * u * (3 - 2 * u) - n * u * u * (1 - u);

export class Walker {
  private readonly bones: Bone[];
  private readonly pelvis: Bone;
  private readonly base = placed();
  /** [clip][bone]: quaternion values of every sample; the pelvis position is kept apart. */
  private readonly turns: Float32Array[][];
  private readonly moves: Float32Array[];
  private readonly legs: Leg[];
  private readonly legBones: ReadonlySet<Bone>;
  private readonly standing: { turns: Quaternion[]; pelvis: Vector3 };
  /** For each movement: when the left foot lands and how long it stays down, as shares of the recorded stride. */
  private readonly contact: { from: number; share: number }[] = [];
  private wanted: number | null = null;
  /** The feet's new paths by speed, counted in steps of GRID_KMH. */
  private readonly solved = new Map<number, Path[]>();

  constructor(root: Object3D, mesh: SkinnedMesh, clips: AnimationClip[]) {
    this.bones = mesh.skeleton.bones;
    const bone = (name: string) => {
      const found = this.bones.find((b) => b.name === name);
      if (!found) throw new Error(`The body file has no bone ${name}.`);
      return found;
    };
    this.pelvis = bone("pelvis");
    root.updateMatrixWorld(true);
    // Everything is worked out in the space of the body file, wherever the page puts the body.
    new Matrix4().copy(root.matrixWorld).invert().multiply(this.pelvis.parent!.matrixWorld)
      .decompose(this.base.p, this.base.q, new Vector3());
    const track = (name: string, bone: string, what: string) => {
      const found = clips.find((c) => c.name === name)?.tracks.find((t) => t.name === `${bone}.${what}`);
      if (!found) throw new Error(`The body file has no ${name} movement for ${bone}.`);
      return Float32Array.from(found.values);
    };
    this.turns = NAMES.map((n) => this.bones.map((b) => track(n, b.name, "quaternion")));
    this.moves = NAMES.map((n) => track(n, "pelvis", "position"));
    this.legs = ["l", "r"].map((side) => {
      const chain = ["thigh", "calf", "foot", "ball"].map((n) => bone(`${n}_${side}`)) as Leg["bones"];
      return {
        bones: chain,
        sole: [solePoints(mesh, chain[2]), solePoints(mesh, chain[3])],
        long: chain[1].position.length() + chain[2].position.length(),
      };
    });
    this.legBones = new Set([this.pelvis, ...this.legs.flatMap((leg) => leg.bones)]);
    for (let c = 1; c < NAMES.length; c++) {
      const soles: Vector3[][] = [];
      for (let i = 0; i < SAMPLES; i++) {
        this.mix(NAMES.map((_, k) => (k === c ? 1 : 0)), i / SAMPLES);
        soles.push(this.sole(this.legs[0]!));
      }
      const { down } = plantFoot(soles, 1);
      this.contact[c] = { from: down[0]! / SAMPLES, share: (down.length - 1) / SAMPLES };
    }
    // The held standing pose, with its feet on the ground.
    this.mix([1, 0, 0, 0], 0);
    const low = Math.min(...this.legs.map((leg) => this.sole(leg).reduce((y, p) => Math.min(y, p.y), Infinity)));
    this.pelvis.position.add(new Vector3(0, -low, 0).applyQuaternion(this.base.q.clone().invert()));
    this.standing = { turns: this.bones.map((b) => b.quaternion.clone()), pelvis: this.pelvis.position.clone() };
  }

  /** Sets every bone for a speed. `phase` counts strides; the left foot lands at whole numbers. */
  pose(kmh: number, phase: number) {
    const { idle, weights } = moving(kmh);
    if (idle >= 1) return this.stand(1);
    const below = Math.floor(kmh / GRID_KMH);
    const share = kmh / GRID_KMH - below;
    const [a, b] = [this.paths(below), this.paths(below + 1)];
    this.wanted = runningContact(kmh);
    this.mix(weights, phase);
    this.legs.forEach((leg, i) => {
      const foot = this.place(leg)[2]!;
      const at = (axis: keyof Path) => read(a[i]![axis], phase) * (1 - share) + read(b[i]![axis], phase) * share;
      foot.p.add(new Vector3(at("x"), at("y"), at("z")));
      this.reach(leg, foot);
    });
    if (idle > 0) this.stand(idle);
  }

  /** Works out one speed that has not been needed yet, so none is slow when it comes. True when all are done. */
  warm(topKmh: number) {
    for (let step = 1; step <= topKmh / GRID_KMH; step++) {
      if (!this.solved.has(step)) {
        this.paths(step);
        return false;
      }
    }
    return true;
  }

  private paths(step: number): Path[] {
    let found = this.solved.get(step);
    if (!found) {
      // The slowest step stands for standing still, where there is no stride.
      const kmh = Math.max(step, 0.5) * GRID_KMH;
      this.wanted = runningContact(kmh);
      this.solved.set(step, (found = this.plant(moving(kmh).weights, strideM(kmh))));
    }
    return found;
  }

  private stand(share: number) {
    this.bones.forEach((b, i) => b.quaternion.slerp(this.standing.turns[i]!, share));
    this.pelvis.position.lerp(this.standing.pelvis, share);
  }

  /** The recorded movements, mixed. */
  private mix(weights: readonly number[], phase: number, only?: ReadonlySet<Bone>) {
    const move = new Vector3();
    const sum = [0, 0, 0, 0];
    const at = weights.map((weight, c) => (weight > 0 ? this.recorded(c, phase) : 0));
    this.bones.forEach((bone, b) => {
      if (only && !only.has(bone)) return;
      sum.fill(0);
      let first: number[] | null = null;
      weights.forEach((weight, c) => {
        if (weight <= 0) return;
        const q = sample(this.turns[c]![b]!, 4, at[c]!);
        first ??= q;
        const sign = q[0]! * first[0]! + q[1]! * first[1]! + q[2]! * first[2]! + q[3]! * first[3]! < 0 ? -weight : weight;
        for (let k = 0; k < 4; k++) sum[k]! += sign * q[k]!;
      });
      bone.quaternion.set(sum[0]!, sum[1]!, sum[2]!, sum[3]!).normalize();
    });
    weights.forEach((weight, c) => {
      if (weight > 0) move.addScaledVector(new Vector3().fromArray(sample(this.moves[c]!, 3, at[c]!)), weight);
    });
    this.pelvis.position.copy(move);
  }

  /** The place in the recording for a place in the stride: runs are stretched so that contact lasts as wanted. */
  private recorded(clip: number, phase: number) {
    if (clip === 0 || this.wanted === null) return phase;
    const { from, share } = this.contact[clip]!;
    if (clip === 1) return from + phase;
    // Left and right halves alike: down for `wanted`, then in the air until the other foot lands.
    const half = Math.floor(phase * 2) / 2;
    const u = phase - half;
    const [down, air] = [share / this.wanted, (0.5 - share) / (0.5 - this.wanted)];
    const turn = (2 * down * air) / (down + air);
    return u < this.wanted
      ? from + half + bend(0, turn * this.wanted, share, turn * this.wanted, u / this.wanted)
      : from + half + bend(share, turn * (0.5 - this.wanted), 0.5, turn * (0.5 - this.wanted), (u - this.wanted) / (0.5 - this.wanted));
  }

  /** Where thigh, shin, foot and toes are now. */
  private place(leg: Leg): Placed[] {
    let at = this.base;
    return [this.pelvis, ...leg.bones].map((bone) => {
      const here = placed();
      here.p.copy(bone.position).applyQuaternion(at.q).add(at.p);
      here.q.copy(at.q).multiply(bone.quaternion);
      return (at = here);
    }).slice(1);
  }

  private sole(leg: Leg): Vector3[] {
    const at = this.place(leg);
    return leg.sole.flatMap((points, i) => points.map((p) => p.clone().applyQuaternion(at[i + 2]!.q).add(at[i + 2]!.p)));
  }

  /** Works out the feet's new paths for one mix of movements and one stride length. */
  private plant(weights: readonly number[], stride: number): Path[] {
    const soles: Vector3[][][] = [[], []];
    for (let i = 0; i < SAMPLES; i++) {
      this.mix(weights, i / SAMPLES, this.legBones);
      this.legs.forEach((leg, side) => soles[side]!.push(this.sole(leg)));
    }
    return soles.map((sole) => plantFoot(sole, stride).path);
  }

  /** Bends thigh and shin so that the foot is at the wanted place, turned as it was. */
  private reach(leg: Leg, foot: Placed) {
    const [thigh, shin] = this.place(leg) as [Placed, Placed];
    const ankle = this.place(leg)[2]!.p;
    const [thighBone, shinBone, footBone] = leg.bones;
    const [a, b] = [shinBone.position.length(), footBone.position.length()];
    const line = foot.p.clone().sub(thigh.p);
    const far = Math.min(line.length(), REACH * leg.long);
    line.normalize();
    // The knee keeps bending the way it was bending.
    const side = shin.p.clone().sub(thigh.p);
    side.addScaledVector(line, -side.dot(line));
    if (side.lengthSq() < 1e-6) side.set(0, 0, 1).addScaledVector(line, -line.z);
    side.normalize();
    const along = (a * a - b * b + far * far) / (2 * far);
    const knee = thigh.p.clone().addScaledVector(line, along).addScaledVector(side, Math.sqrt(Math.max(0, a * a - along * along)));
    const end = thigh.p.clone().addScaledVector(line, far);

    const swing = (from: Vector3, was: Vector3, now: Vector3, start: Vector3) =>
      new Quaternion().setFromUnitVectors(was.clone().sub(from).normalize(), now.clone().sub(start).normalize());
    const thighTurn = swing(thigh.p, shin.p, knee, thigh.p).multiply(thigh.q);
    const shinTurn = swing(shin.p, ankle, end, knee).multiply(shin.q);
    const pelvis = this.base.q.clone().multiply(this.pelvis.quaternion);
    thighBone.quaternion.copy(pelvis.invert().multiply(thighTurn));
    shinBone.quaternion.copy(thighTurn.invert().multiply(shinTurn));
    footBone.quaternion.copy(shinTurn.invert().multiply(foot.q));
  }
}

/** The mix of movements at a speed: how much standing, and the shares of the rest. */
function moving(kmh: number) {
  const g = gait(kmh);
  const all = 1 - g.idle;
  return { idle: g.idle, weights: all > 0 ? [0, g.walk / all, g.jog / all, g.sprint / all] : [1, 0, 0, 0] };
}

function sample(values: Float32Array, size: number, phase: number): number[] {
  const count = values.length / size;
  const at = (phase - Math.floor(phase)) * count;
  const i = Math.floor(at) % count;
  const j = (i + 1) % count;
  const f = at - Math.floor(at);
  let sign = 1;
  if (size === 4) {
    let dot = 0;
    for (let k = 0; k < 4; k++) dot += values[i * 4 + k]! * values[j * 4 + k]!;
    if (dot < 0) sign = -1;
  }
  return Array.from({ length: size }, (_, k) => values[i * size + k]! * (1 - f) + sign * values[j * size + k]! * f);
}

/** The underside of one bone's skin, in that bone's space. */
function solePoints(mesh: SkinnedMesh, bone: Bone): Vector3[] {
  const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
  const index = mesh.skeleton.bones.indexOf(bone);
  const cells = new Map<string, number>();
  for (let v = 0; v < position!.count; v++) {
    let own = 0;
    for (let k = 0; k < 4; k++) if (skinIndex!.getComponent(v, k) === index) own += skinWeight!.getComponent(v, k);
    if (own > 0.5 && position!.getY(v) < 0.04) {
      // One point, the lowest, for each square centimetre is enough.
      const cell = `${Math.round(position!.getX(v) * 100)},${Math.round(position!.getZ(v) * 100)}`;
      const other = cells.get(cell);
      if (other === undefined || position!.getY(v) < position!.getY(other)) cells.set(cell, v);
    }
  }
  return [...cells.values()].map((v) =>
    new Vector3().fromBufferAttribute(position!, v).applyMatrix4(mesh.skeleton.boneInverses[index]!));
}

function plantFoot(soles: Vector3[][], stride: number): { path: Path; down: number[] } {
  const low = soles.map((points) => points.reduce((y, p) => Math.min(y, p.y), Infinity));
  const floor = Math.min(...low);
  const load = soles.map((points, i) => points.map((p) => Math.exp((low[i]! - p.y) / SOFT_M)));
  // How far the loaded part of the sole goes from each sample to the next.
  const slip = soles.map((points, i) => {
    const next = wrap(i + 1);
    let [x, z, sum] = [0, 0, 0];
    points.forEach((p, k) => {
      const w = load[i]![k]! + load[next]![k]!;
      x += w * (soles[next]![k]!.x - p.x);
      z += w * (soles[next]![k]!.z - p.z);
      sum += w;
    });
    return { x: x / sum, z: z / sum };
  });
  const isDown = low.map((y, i) => y < floor + DOWN_M && slip[i]!.z < 0);
  // The longest unbroken run of "down".
  let [start, length] = [0, 0];
  for (let i = 0; i < SAMPLES; i++) {
    let n = 0;
    while (n < SAMPLES && isDown[wrap(i + n)]) n++;
    if (n > length) [start, length] = [i, n];
  }
  length = Math.min(length, SAMPLES - 4);
  const down = Array.from({ length: length + 1 }, (_, n) => wrap(start + n));

  const path: Path = { x: new Float64Array(SAMPLES), y: new Float64Array(SAMPLES), z: new Float64Array(SAMPLES) };
  const fix = { x: slip.map((s) => -s.x), z: slip.map((s) => -s.z - stride / SAMPLES) };
  for (const axis of ["x", "z"] as const) {
    let sum = 0;
    let total = 0;
    down.forEach((i, n) => {
      if (n) sum += fix[axis][down[n - 1]!]!;
      path[axis][i] = sum;
      total += sum;
    });
    for (const i of down) path[axis][i]! -= total / down.length;
  }
  for (const i of down) path.y[i] = -low[i]!;
  const [first, last] = [down[0]!, down[length]!];
  const up = SAMPLES - length;
  for (let n = 1; n < up; n++) {
    const i = wrap(last + n);
    const u = n / up;
    for (const axis of ["x", "z"] as const) {
      // Half the speed at both ends: enough to leave and land without a jerk, without a longer swing.
      path[axis][i] = bend(
        path[axis][last]!, (fix[axis][wrap(last - 1)]! * up) / 2, path[axis][first]!, (fix[axis][first]! * up) / 2, u);
    }
    const clear = CLEAR_M * Math.min(1, Math.sin(Math.PI * u) * 1.5);
    path.y[i] = Math.max(path.y[last]! * (1 - u) + path.y[first]! * u, clear - low[i]!);
  }
  return { path, down };
}
