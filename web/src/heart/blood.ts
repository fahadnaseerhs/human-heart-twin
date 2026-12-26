// Blood as moving dots. Each chamber dot is a fixed share of the real volume, carried by the calculated flow.
import * as T from "three";
import type { HeartInfo } from "../data/types";
import type { Arrays, Scaled } from "./arrays";
import { clamp } from "./life";

const MAX = 12000;
const TOTAL = 6500; // chamber dots when full
const STEP_BUDGET_MS = 7; // of the 33 ms that 30 pictures a second allow
type Colour = [number, number, number];
const RED: Colour = [1, 0.3, 0.17];
const BLUE: Colour = [0.34, 0.55, 1];
const LEFT_VENTRICLE = 1; // labels 1..6: left/right ventricle, atrium, great artery; odd is the left side
const SIDES = [[1, 3, 5], [2, 4, 6]] as const;

export type Pipe = HeartInfo["pipes"][number] & { curve: T.QuadraticBezierCurve3; length: number };
/** How squeezed the lower (c) and upper (a) chambers are. */
export interface Squeeze {
  c: number;
  a: number;
}
type SpeedName = "SX" | "SA" | "DX" | "DA"; // squeezing or drawing in, by the lower (X) or upper (A) chambers
type ShapeName = "moveX" | "moveA" | "growX" | "growA";

function dotTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 32;
  const x = c.getContext("2d")!;
  const g = x.createRadialGradient(16, 16, 2, 16, 16, 15);
  g.addColorStop(0, "#fff");
  g.addColorStop(0.6, "#ffffffd0");
  g.addColorStop(1, "#fff0");
  x.fillStyle = g;
  x.fillRect(0, 0, 32, 32);
  return new T.CanvasTexture(c);
}

class Dots {
  n = 0;
  readonly object: T.Points<T.BufferGeometry, T.PointsMaterial>;
  private readonly max: number;
  private readonly p: Float32Array;
  private readonly c: Float32Array;

  constructor(max: number, size: number, order: number, map: T.Texture) {
    this.max = max;
    this.p = new Float32Array(max * 3);
    this.c = new Float32Array(max * 4);
    const g = new T.BufferGeometry();
    for (const [k, a, s] of [["position", this.p, 3], ["color", this.c, 4]] as const) {
      g.setAttribute(k, new T.BufferAttribute(a, s).setUsage(T.DynamicDrawUsage));
    }
    const m = new T.PointsMaterial({ size, map, vertexColors: true, transparent: true, depthWrite: false, toneMapped: false });
    this.object = new T.Points(g, m);
    this.object.frustumCulled = false;
    this.object.renderOrder = order;
  }
  /** f lightens the colour towards white. */
  add(x: number, y: number, z: number, c: Colour, alpha: number, f = 0) {
    if (this.n >= this.max) return;
    const i = this.n++, p = i * 3, q = i * 4;
    this.p[p] = x; this.p[p + 1] = y; this.p[p + 2] = z;
    this.c[q] = c[0] + (1 - c[0]) * f; this.c[q + 1] = c[1] + (1 - c[1]) * f; this.c[q + 2] = c[2] + (1 - c[2]) * f; this.c[q + 3] = alpha;
  }
  flush() {
    const g = this.object.geometry;
    g.setDrawRange(0, this.n);
    g.getAttribute("position").needsUpdate = g.getAttribute("color").needsUpdate = true;
  }
}

interface SmallDot { s: number; e: number; i: number; at: number; a: number; b: number }

export class Blood {
  /** mL that each dot stands for. */
  readonly share: number;
  /** mL the dots really carried through each pipe since the heart opened; outflow is positive. */
  readonly passed: Record<string, number>;
  readonly objects: T.Object3D[];
  readonly trash: { dispose(): void }[];
  readonly nodes: number;

  private readonly info: HeartInfo;
  private readonly pipes: Pipe[];
  private readonly plane: T.Plane;
  private readonly NX: number;
  private readonly NY: number;
  private readonly NZ: number;
  private readonly NXY: number;
  private readonly lab: Uint8Array;
  private readonly F: Record<ShapeName, Scaled>;
  /** Speeds per unit of squeeze, in cells. */
  private readonly speed: Record<SpeedName, Float32Array>;
  private readonly wet: Uint32Array;
  private readonly blend: Float32Array;
  private readonly q = new Float32Array(MAX * 3);
  private readonly alive = new Uint8Array(MAX);
  private readonly blue = new Uint8Array(MAX);
  private readonly gateAt: Map<number, number>;
  private readonly reach: number;
  private readonly debt: Float64Array;
  private readonly toEnd: Uint8Array;
  private readonly pipeLabel: number[];
  private readonly waiting: number[][];
  private readonly left: { full: number; perC: number; perA: number };
  private readonly near: Dots;
  private readonly piped: Dots;
  private readonly fine: Dots;
  private readonly pipeDots: { k: number; normals: T.Vector3[]; binormals: T.Vector3[]; spots: T.Vector3[]; dots: [number, number, number][] }[];
  private readonly dp: Float32Array;
  private readonly dx: Float32Array;
  private readonly da: Float32Array;
  private readonly dr: Float32Array;
  private readonly past: Uint8Array | null;
  private readonly along: Float32Array;
  private readonly small: SmallDot[];
  private free: number[] = [];
  private fresh = false;
  private steps = 0;
  private stepMs = 2; // what one step costs on this computer, measured as we go
  private field: Float32Array;
  private gain = 1;
  private readonly v = new Float64Array(3); // the last flow read
  private now: Squeeze = { c: 0, a: 0 };

  constructor(info: HeartInfo, arrays: Arrays, pipes: Pipe[], plane: T.Plane) {
    const f = info.flow;
    this.info = info;
    this.pipes = pipes;
    this.plane = plane;
    [this.NX, this.NY, this.NZ] = f.dim;
    this.NXY = this.NX * this.NY;
    this.lab = arrays.get("flow_label", "u1");
    const field = (k: ShapeName) => arrays.scaled("flow_" + k);
    this.F = { moveX: field("moveX"), moveA: field("moveA"), growX: field("growX"), growA: field("growA") };
    const speed = (k: SpeedName) => {
      const { v, s } = arrays.scaled("flow_" + k);
      const out = new Float32Array(v.length);
      for (let i = 0; i < out.length; i++) out[i] = (v[i]! * s) / f.h;
      return out;
    };
    this.speed = { SX: speed("SX"), SA: speed("SA"), DX: speed("DX"), DA: speed("DA") };
    this.wet = Uint32Array.from(this.lab.keys()).filter((n) => this.lab[n]! > 0);
    this.blend = new Float32Array(this.lab.length * 3);
    this.field = this.blend;
    this.gateAt = new Map(f.cells.map((n, i) => [n, i]));
    const cellMl = f.h ** 3 / 1000;
    this.share = (this.wet.length * cellMl) / TOTAL;
    let most = 0;
    for (const x of this.F.moveX.v) most = Math.max(most, Math.abs(x));
    this.reach = most * this.F.moveX.s * 1.8 + 4;
    this.debt = new Float64Array(pipes.length);
    this.passed = Object.fromEntries(pipes.map((p) => [p.name, 0]));
    const left = { full: 0, perC: 0, perA: 0 };
    for (const n of this.wet) if (this.lab[n] === LEFT_VENTRICLE) {
      left.full += cellMl;
      left.perC += cellMl * this.F.growX.v[n]! * this.F.growX.s;
      left.perA += cellMl * this.F.growA.v[n]! * this.F.growA.s;
    }
    this.left = left;

    // Cells from each cell of a big artery to its open end.
    this.toEnd = new Uint8Array(this.lab.length).fill(255);
    let ring = f.cells.filter((_, i) => pipes[f.gate[i]! - 1]!.outflow);
    for (const n of ring) this.toEnd[n] = 0;
    for (let d = 1; ring.length && d < 250; d++) {
      const next: number[] = [];
      for (const n of ring) for (const s of [1, -1, this.NX, -this.NX, this.NXY, -this.NXY]) {
        if (this.lab[n + s] === this.lab[n] && this.toEnd[n + s] === 255) { this.toEnd[n + s] = d; next.push(n + s); }
      }
      ring = next;
    }
    this.pipeLabel = pipes.map((p, k) => (p.outflow ? this.lab[f.cells[f.gate.indexOf(k + 1)]!]! : 0));
    this.waiting = pipes.map(() => []);

    this.pipeDots = pipes.map((p, k) => {
      const count = Math.round((Math.PI * p.r ** 2 * p.length) / 1000 / this.share);
      const { normals, binormals } = p.curve.computeFrenetFrames(28, false);
      const spots = Array.from({ length: 29 }, (_, i) => p.curve.getPointAt(i / 28));
      const dots = Array.from({ length: count }, (): [number, number, number] => {
        const a = Math.random() * 7, r = Math.sqrt(Math.random()) * p.r * 0.92;
        return [Math.random(), Math.cos(a) * r, Math.sin(a) * r];
      });
      return { k, normals, binormals, spots, dots };
    });

    this.dp = arrays.get("dot_p", "<f4");
    this.dx = arrays.get("dot_x", "<f4");
    this.da = arrays.get("dot_a", "<f4");
    this.dr = arrays.get("dot_r", "<f4");
    this.past = info.name.endsWith("-attack") ? arrays.get("dot_s", "u1") : null;
    this.nodes = this.dp.length / 3;
    this.along = new Float32Array(this.nodes);
    const { spans } = info.arteries, dp = this.dp;
    for (const [s, n] of spans) for (let i = s + 1; i < s + n; i++) {
      const a = i * 3, b = a - 3;
      this.along[i] = this.along[i - 1]! + Math.hypot(dp[a]! - dp[b]!, dp[a + 1]! - dp[b + 1]!, dp[a + 2]! - dp[b + 2]!);
    }
    const lengths = spans.map(([s, n]) => this.along[s + n - 1]!), sum = lengths.reduce((a, b) => a + b, 0);
    this.small = spans.flatMap(([s, n], i) => Array.from({ length: Math.round((2400 * lengths[i]!) / sum) }, () => {
      const a = Math.random() * 7, r = Math.sqrt(Math.random()) * 0.72;
      const u = s + Math.floor(Math.random() * (n - 1));
      return { s, e: s + n - 1, i: u, at: this.along[u]!, a: Math.cos(a) * r, b: Math.sin(a) * r };
    }));

    // Last, so that a damaged file stops the work before anything here needs giving back.
    const map = dotTexture();
    this.near = new Dots(MAX, 2.1, 4, map);
    this.piped = new Dots(4200, 2, 5, map);
    this.fine = new Dots(3000, 0.55, 3.5, map);
    const sets = [this.near, this.piped, this.fine];
    this.objects = sets.map((d) => d.object);
    this.trash = [map, ...sets.flatMap((d) => [d.object.geometry, d.object.material])];
  }

  /** The left ventricle's drawn volume, added up from its cells. */
  leftMl({ c, a }: Squeeze) {
    return this.left.full + this.left.perC * c + this.left.perA * a;
  }

  /** Where a point of a heart artery is now. */
  node(i: number, out: T.Vector3) {
    const { c, a } = this.now, b = i * 3, { dp, dx, da } = this;
    return out.set(dp[b]! + dx[b]! * c + da[b]! * a, dp[b + 1]! + dx[b + 1]! * c + da[b + 1]! * a, dp[b + 2]! + dx[b + 2]! * c + da[b + 2]! * a);
  }

  private cell(x: number, y: number, z: number) {
    const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
    return i < 0 || j < 0 || k < 0 || i >= this.NX || j >= this.NY || k >= this.NZ ? -1 : i + this.NX * j + this.NXY * k;
  }
  private cellOf(i: number) {
    return this.cell(this.q[i * 3]!, this.q[i * 3 + 1]!, this.q[i * 3 + 2]!);
  }
  private put(i: number, n: number) {
    const { q, NX, NY, NXY } = this;
    q[i * 3] = (n % NX) + Math.random() * 0.998;
    q[i * 3 + 1] = (Math.floor(n / NX) % NY) + Math.random() * 0.998;
    q[i * 3 + 2] = Math.floor(n / NXY) + Math.random() * 0.998;
    this.alive[i] = 1;
    this.blue[i] = this.lab[n]! % 2 === 0 ? 1 : 0;
  }
  private leave(i: number, k: number) {
    this.alive[i] = 0;
    this.free.push(i);
    this.debt[k]!--;
    this.passed[this.pipes[k]!.name]! += this.share;
  }
  /** A cell's volume now, against its volume in the full shape. */
  private size(n: number, { c, a }: Squeeze) {
    const { growX, growA } = this.F;
    return Math.max(0.2, 1 + c * growX.v[n]! * growX.s + a * growA.v[n]! * growA.s);
  }
  private seed(at: Squeeze) {
    this.alive.fill(0);
    this.free = Array.from({ length: MAX }, (_, i) => MAX - 1 - i);
    const full = this.info.flow.h ** 3 / 1000 / this.share;
    for (const n of this.wet) {
      let m = full * this.size(n, at);
      while (this.free.length && (m >= 1 || Math.random() < m)) { this.put(this.free.pop()!, n); m--; }
    }
    this.debt.fill(0);
    this.fresh = true;
  }

  /**
   * Reads the flow at a point into `v`, scaled by `j`. Each component lives on the face between two cells,
   * so nothing leaks through a wall. Written out in full: this is the busiest line of the page.
   */
  private flowAt(x: number, y: number, z: number, j: number) {
    const { field: A, NX, NY, NZ, NXY, v } = this, g = this.gain * j, Y = NX * 3, Z = NXY * 3;
    x -= 0.5; y -= 0.5; z -= 0.5;
    const i = Math.floor(x), k = Math.floor(y), l = Math.floor(z), i1 = Math.floor(x - 0.5), k1 = Math.floor(y - 0.5), l1 = Math.floor(z - 0.5);
    v[0] = v[1] = v[2] = 0;
    if (i1 < 0 || k1 < 0 || l1 < 0 || i > NX - 2 || k > NY - 2 || l > NZ - 2) return;
    const u = x - i, w = y - k, t = z - l, u1 = x - 0.5 - i1, w1 = y - 0.5 - k1, t1 = z - 0.5 - l1;
    let b = (i1 + NX * k + NXY * l) * 3;
    v[0] = g * ((1 - t) * ((1 - w) * ((1 - u1) * A[b]! + u1 * A[b + 3]!) + w * ((1 - u1) * A[b + Y]! + u1 * A[b + Y + 3]!))
      + t * ((1 - w) * ((1 - u1) * A[b + Z]! + u1 * A[b + Z + 3]!) + w * ((1 - u1) * A[b + Y + Z]! + u1 * A[b + Y + Z + 3]!)));
    b = (i + NX * k1 + NXY * l) * 3 + 1;
    v[1] = g * ((1 - t) * ((1 - w1) * ((1 - u) * A[b]! + u * A[b + 3]!) + w1 * ((1 - u) * A[b + Y]! + u * A[b + Y + 3]!))
      + t * ((1 - w1) * ((1 - u) * A[b + Z]! + u * A[b + Z + 3]!) + w1 * ((1 - u) * A[b + Y + Z]! + u * A[b + Y + Z + 3]!)));
    b = (i + NX * k + NXY * l1) * 3 + 2;
    v[2] = g * ((1 - t1) * ((1 - w) * ((1 - u) * A[b]! + u * A[b + 3]!) + w * ((1 - u) * A[b + Y]! + u * A[b + Y + 3]!))
      + t1 * ((1 - w) * ((1 - u) * A[b + Z]! + u * A[b + Z + 3]!) + w * ((1 - u) * A[b + Y + Z]! + u * A[b + Y + Z + 3]!)));
  }

  /** Moves the dots by the volumes that flow while the heart goes from one squeeze to the next. */
  private step(p0: Squeeze, p1: Squeeze) {
    const { q, lab, blend, v } = this;
    if (++this.steps % 6 === 0) this.balance(p0);
    const dc = p1.c - p0.c, da = p1.a - p0.a, middle = { c: p0.c + dc / 2, a: p0.a + da / 2 };
    const s = dc > 1e-9 ? "S" : "D", X = this.speed[`${s}X`], K = this.speed[`${s}A`];
    // The two flows are only mixed while the upper chambers squeeze. Otherwise one flow, scaled, is the same thing.
    if (Math.abs(da) > 1e-9) {
      for (const n of this.wet) for (let b = n * 3; b < n * 3 + 3; b++) blend[b] = X[b]! * dc + K[b]! * da;
      this.field = blend; this.gain = 1;
    } else { this.field = X; this.gain = dc; }
    const velocity = (x: number, y: number, z: number) => {
      const n = this.cell(x, y, z);
      if (n < 0 || !lab[n]) { v[0] = v[1] = v[2] = 0; return; }
      this.flowAt(x, y, z, 1 / this.size(n, middle));
    };
    const isWet = (x: number, y: number, z: number) => { const n = this.cell(x, y, z); return n >= 0 && lab[n]! > 0; };
    for (const w of this.waiting) w.length = 0;
    for (let i = 0; i < MAX; i++) {
      if (!this.alive[i]) continue;
      const b = i * 3;
      velocity(q[b]!, q[b + 1]!, q[b + 2]!);
      // Fast dots take several short steps, and slide along a wall instead of stopping at it.
      const parts = Math.min(8, Math.ceil(Math.max(Math.abs(v[0]!), Math.abs(v[1]!), Math.abs(v[2]!)) / 0.6) || 1);
      for (let e = 0; e < parts; e++) {
        const x = q[b]!, y = q[b + 1]!, z = q[b + 2]!;
        if (e) velocity(x, y, z);
        velocity(x + v[0]! / parts / 2, y + v[1]! / parts / 2, z + v[2]! / parts / 2);
        const X = Math.fround(x + v[0]! / parts), Y = Math.fround(y + v[1]! / parts), Z = Math.fround(z + v[2]! / parts);
        if (isWet(X, Y, Z)) { q[b] = X; q[b + 1] = Y; q[b + 2] = Z; } else {
          if (isWet(X, y, z)) q[b] = X;
          if (isWet(q[b]!, Y, z)) q[b + 1] = Y;
          if (isWet(q[b]!, q[b + 1]!, Z)) q[b + 2] = Z;
        }
      }
      const g = this.gateAt.get(this.cellOf(i));
      if (g !== undefined) this.waiting[this.info.flow.gate[g]! - 1]!.push(i);
    }
    this.pipes.forEach((_, k) => this.exchange(k, s, dc, da));
  }

  /** Each pipe takes or gives exactly the volume the calculation says. */
  private exchange(k: number, s: "S" | "D", dc: number, da: number) {
    const p = this.pipes[k]!, f = this.info.flow, wait = this.waiting[k]!, debt = this.debt;
    debt[k]! += (p.ml[`${s}X`]! * dc + p.ml[`${s}A`]! * da) / this.share;
    while (debt[k]! >= 1 && wait.length) {
      const j = Math.floor(Math.random() * wait.length), i = wait[j]!;
      wait[j] = wait.at(-1)!;
      wait.pop();
      this.leave(i, k);
    }
    if (debt[k]! >= 1 && p.outflow) {
      // Some dots lag along the wall. The nearest ones leave, so the pipe carries its full volume.
      const late: [number, number][] = [];
      for (let i = 0; i < MAX; i++) if (this.alive[i]) {
        const n = this.cellOf(i);
        if (this.lab[n] === this.pipeLabel[k] && this.toEnd[n]! < 255) late.push([this.toEnd[n]!, i]);
      }
      late.sort((x, y) => x[0] - y[0]);
      for (const [, i] of late) { if (debt[k]! < 1) break; this.leave(i, k); }
    }
    if (debt[k]! <= -1) {
      const ox = f.out[`${s}X`], oa = f.out[`${s}A`], from: [number, number][] = [];
      let sum = 0;
      f.cells.forEach((n, e) => {
        if (f.gate[e] !== k + 1) return;
        const w = -(ox[e]! * dc + oa[e]! * da);
        if (w > 0) from.push([n, (sum += w)]);
      });
      while (debt[k]! <= -1 && this.free.length && from.length) {
        const u = Math.random() * sum;
        this.put(this.free.pop()!, (from.find((c) => c[1] >= u) ?? from.at(-1)!)[0]);
        debt[k]!++;
        this.passed[p.name]! -= this.share;
      }
    }
  }

  /** Dots are few, so small errors pile up. A few move from an overfull part to an underfull one on the same side. */
  private balance(at: Squeeze) {
    const want = new Float64Array(11), lists = () => Array.from({ length: 11 }, (): number[] => []);
    const have = lists(), cells = lists(), cellMl = this.info.flow.h ** 3 / 1000;
    for (const n of this.wet) { const l = this.lab[n]!; want[l]! += (this.size(n, at) * cellMl) / this.share; cells[l]!.push(n); }
    for (let i = 0; i < MAX; i++) if (this.alive[i]) have[this.lab[this.cellOf(i)]!]?.push(i);
    for (const side of SIDES) for (let r = 0; r < 14; r++) {
      // A side that is short overall shares the shortage, so no small part runs thin.
      const all = side.reduce((n, k) => n + have[k]!.length, 0) / side.reduce((n, k) => n + want[k]!, 0);
      const over = side.map((k) => have[k]!.length - want[k]! * all);
      const from = over.indexOf(Math.max(...over)), to = over.indexOf(Math.min(...over));
      if (over[from]! < 4 || over[to]! > -4) break;
      const list = have[side[from]!]!, j = Math.floor(Math.random() * list.length), i = list[j]!, room = cells[side[to]!]!;
      list[j] = list.at(-1)!;
      list.pop();
      have[side[to]!]!.push(i);
      this.put(i, room[Math.floor(Math.random() * room.length)]!);
    }
  }

  /**
   * Follows the heart along `path` (0 to 1) over `ms` of heart time. The chamber dots only move while
   * someone can see inside; the pipes and the heart's own arteries always do.
   */
  advance(path: (u: number) => Squeeze, ms: number, inside: boolean) {
    const p0 = path(0), p1 = path(1);
    if (inside && !this.fresh) this.seed(p0);
    if (!inside) this.fresh = false;
    if (inside && (ms > 0 || p0.c !== p1.c || p0.a !== p1.a)) {
      // Small steps are smoother. A busy computer takes fewer, larger ones; the volumes stay exact either way.
      const k = clamp(Math.ceil(ms / 9), 1, Math.max(1, Math.floor(STEP_BUDGET_MS / this.stepMs)));
      const start = performance.now();
      for (let i = 0; i < k; i++) this.step(path(i / k), path((i + 1) / k));
      this.stepMs += ((performance.now() - start) / k - this.stepMs) * 0.2;
    }
    const dc = p1.c - p0.c, da = p1.a - p0.a, s = dc > 1e-9 ? "S" : "D";
    this.pipes.forEach((p, k) => {
      const move = ((p.ml[`${s}X`]! * dc + p.ml[`${s}A`]! * da) * 1000) / (Math.PI * p.r ** 2) / p.length;
      for (const d of this.pipeDots[k]!.dots) d[0] = (((d[0] + move) % 1) + 1) % 1;
    });
    // Heart arteries fill mostly while the muscle is relaxed. Typical speed, not measured.
    const push = ms * 0.19 * (dc > 1e-9 ? 0.35 : 1.25);
    for (const d of this.small) {
      if (this.past?.[d.i]) { d.at = -1; continue; } // past the blockage: no blood
      if (d.at < 0) { d.i = d.s; d.at = 0; }
      d.at += push * this.dr[d.i * 2 + 1]!;
      while (d.i < d.e - 1 && this.along[d.i + 1]! < d.at) d.i++;
      if (d.at >= this.along[d.e]!) { d.i = d.s; d.at = Math.random() * 2; }
    }
  }

  private carried(G: Scaled, x: number, y: number, z: number, out: Colour) {
    const { NX, NY, NZ, NXY } = this;
    x -= 0.5; y -= 0.5; z -= 0.5;
    const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
    out[0] = out[1] = out[2] = 0;
    if (i < 0 || j < 0 || k < 0 || i > NX - 2 || j > NY - 2 || k > NZ - 2) return;
    for (let e = 0; e < 8; e++) {
      const a = e & 1, b = (e >> 1) & 1, c = e >> 2;
      const w = (a ? x - i : 1 - x + i) * (b ? y - j : 1 - y + j) * (c ? z - k : 1 - z + k) * G.s;
      const n = (i + a + NX * (j + b) + NXY * (k + c)) * 3;
      out[0] += w * G.v[n]!; out[1] += w * G.v[n + 1]!; out[2] += w * G.v[n + 2]!;
    }
  }

  draw(at: Squeeze, inside: boolean, arteries: boolean, eye: T.Vector3) {
    this.now = at;
    const { c, a: kick } = at, { near, piped, fine, q, plane } = this, { h, lo } = this.info.flow;
    const P = plane.normal, W = plane.constant, seen = (x: number, y: number, z: number) => P.x * x + P.y * y + P.z * z + W >= 0;
    near.n = piped.n = fine.n = 0;
    if (inside) {
      const X: Colour = [0, 0, 0], K: Colour = [0, 0, 0];
      for (let i = 0; i < MAX; i++) {
        if (!this.alive[i]) continue;
        const qx = q[i * 3]!, qy = q[i * 3 + 1]!, qz = q[i * 3 + 2]!, x = lo[0] + qx * h, y = lo[1] + qy * h, z = lo[2] + qz * h;
        // Skip dots clearly on the cut-away side before the costly lookup: a wall never moves this far per beat.
        if (P.x * x + P.y * y + P.z * z + W < -this.reach) continue;
        this.carried(this.F.moveX, qx, qy, qz, X);
        if (kick > 0.001) this.carried(this.F.moveA, qx, qy, qz, K); else K[0] = K[1] = K[2] = 0;
        const px = x + X[0] * c + K[0] * kick, py = y + X[1] * c + K[1] * kick, pz = z + X[2] * c + K[2] * kick;
        if (seen(px, py, pz)) near.add(px, py, pz, this.blue[i] ? BLUE : RED, 0.85);
      }
    }
    for (const { k, normals, binormals, spots, dots } of this.pipeDots) {
      const colour = this.pipes[k]!.blue ? BLUE : RED;
      for (const [u, a, b] of dots) {
        const s = u * 28, i = Math.min(27, Math.floor(s)), e = s - i, A = spots[i]!, B = spots[i + 1]!, N = normals[i]!, M = binormals[i]!;
        const x = A.x + (B.x - A.x) * e + N.x * a + M.x * b, y = A.y + (B.y - A.y) * e + N.y * a + M.y * b, z = A.z + (B.z - A.z) * e + N.z * a + M.z * b;
        if (!inside || seen(x, y, z)) piped.add(x, y, z, colour, 0.9 * (1 - clamp((u - 0.55) / 0.45)), 0.12);
      }
    }
    if (arteries) this.drawArteries(eye);
    near.flush();
    piped.flush();
    fine.flush();
  }

  private drawArteries(eye: T.Vector3) {
    const A = new T.Vector3(), B = new T.Vector3(), D = new T.Vector3(), N = new T.Vector3(), M = new T.Vector3();
    for (const d of this.small) {
      if (d.at < 0) continue;
      this.node(d.i, A);
      this.node(d.i + 1, B);
      const start = this.along[d.i]!, len = this.along[d.i + 1]! - start || 1, e = clamp((d.at - start) / len);
      const r = this.dr[d.i * 2]! * (1 - e) + this.dr[d.i * 2 + 2]! * e;
      D.subVectors(B, A).normalize();
      N.set(D.y, -D.x, 0);
      if (N.lengthSq() < 1e-4) N.set(1, 0, 0);
      N.normalize();
      M.crossVectors(D, N);
      A.lerp(B, e).addScaledVector(N, d.a * r).addScaledVector(M, d.b * r);
      // Arteries lie half sunk in the muscle: step along the line of sight so it does not hide them.
      A.addScaledVector(D.subVectors(eye, A).normalize(), 2.5);
      this.fine.add(A.x, A.y, A.z, [1, 0.42, 0.25], 1, 0.25);
    }
  }
}
