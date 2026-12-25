// Blood as moving dots. Each chamber dot is a fixed share of the real volume, carried by the calculated flow.
import * as T from "three";

const BEAT = 900, MAX = 12000, TOTAL = 6500;
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const wrap = x => (x % BEAT + BEAT) % BEAT;
const RED = [1, .30, .17], BLUE = [.34, .55, 1];

const dotTexture = (() => {
  const c = document.createElement("canvas");
  c.width = c.height = 32;
  const x = c.getContext("2d"), g = x.createRadialGradient(16, 16, 2, 16, 16, 15);
  g.addColorStop(0, "#fff"); g.addColorStop(.6, "#ffffffd0"); g.addColorStop(1, "#fff0");
  x.fillStyle = g; x.fillRect(0, 0, 32, 32);
  return new T.CanvasTexture(c);
})();

class Dots {
  constructor(max, size, order) {
    this.max = max; this.n = 0;
    this.p = new Float32Array(max * 3); this.c = new Float32Array(max * 4);
    this.g = new T.BufferGeometry();
    for (const [k, a, s] of [["position", this.p, 3], ["color", this.c, 4]]) {
      const b = new T.BufferAttribute(a, s);
      b.setUsage(T.DynamicDrawUsage);
      this.g.setAttribute(k, b);
    }
    this.m = new T.PointsMaterial({ size, map: dotTexture, vertexColors: true, transparent: true, depthWrite: false, toneMapped: false });
    this.object = new T.Points(this.g, this.m);
    this.object.frustumCulled = false; this.object.renderOrder = order;
  }
  add(x, y, z, c, a, f = 0) {
    if (this.n >= this.max) return;
    const i = this.n++;
    this.p[i * 3] = x; this.p[i * 3 + 1] = y; this.p[i * 3 + 2] = z;
    this.c[i * 4] = c[0] + (1 - c[0]) * f; this.c[i * 4 + 1] = c[1] + (1 - c[1]) * f; this.c[i * 4 + 2] = c[2] + (1 - c[2]) * f; this.c[i * 4 + 3] = a;
  }
  flush() { this.g.setDrawRange(0, this.n); this.g.attributes.position.needsUpdate = this.g.attributes.color.needsUpdate = true; }
}

export class Blood {
  constructor(info, raw, get, pipes, plane) {
    const f = info.flow;
    Object.assign(this, { info, f, pipes, plane });
    [this.NX, this.NY, this.NZ] = f.dim;
    this.NXY = this.NX * this.NY; this.h = f.h; this.lo = f.lo;
    this.lab = get("flow_label");
    this.F = Object.fromEntries(["SX", "SA", "DX", "DA", "moveX", "moveA", "growX", "growA"].map(k => [k, raw("flow_" + k)]));
    this.wet = Uint32Array.from(this.lab.keys()).filter(n => this.lab[n]);
    this.mix = new Float32Array(this.lab.length * 3);
    this.q = new Float32Array(MAX * 3); this.alive = new Uint8Array(MAX); this.blue = new Uint8Array(MAX);
    this.gateAt = new Map(f.cells.map((n, i) => [n, i]));
    this.share = this.wet.length * f.h ** 3 / 1000 / TOTAL;
    let most = 0;
    for (const x of this.F.moveX.v) most = Math.max(most, Math.abs(x));
    this.reach = most * this.F.moveX.s * 1.8 + 4;
    this.from = 0; this.to = 1; this.shiver = false; this.blocked = false;
    this.debt = new Float64Array(pipes.length);
    this.tally = Object.fromEntries(pipes.map(p => [p.name, 0]));
    this.passed = { ...this.tally }; // what the dots really carried
    // Cells from each cell of a big artery to its open end.
    this.toEnd = new Uint8Array(this.lab.length).fill(255);
    let ring = f.cells.filter((n, i) => pipes[f.gate[i] - 1].outflow);
    for (const n of ring) this.toEnd[n] = 0;
    for (let d = 1; ring.length && d < 250; d++) {
      const next = [];
      for (const n of ring) for (const s of [1, -1, this.NX, -this.NX, this.NXY, -this.NXY]) {
        if (this.lab[n + s] === this.lab[n] && this.toEnd[n + s] === 255) { this.toEnd[n + s] = d; next.push(n + s); }
      }
      ring = next;
    }
    this.pipeLabel = pipes.map((p, k) => p.outflow ? this.lab[f.cells[f.gate.indexOf(k + 1)]] : 0);
    this.early = [];
    this.waiting = pipes.map(() => []);
    this.fresh = false;
    this.steps = 0;

    this.near = new Dots(MAX, 4.6, 4);
    this.piped = new Dots(4200, 4.6, 5);
    this.fine = new Dots(3000, 4.2, 3.5);
    this.objects = [this.near.object, this.piped.object, this.fine.object];
    this.trash = [this.near, this.piped, this.fine].flatMap(d => [d.g, d.m]);

    this.pipeDots = pipes.map((p, k) => {
      const n = Math.round(Math.PI * p.r ** 2 * p.length / 1000 / this.share);
      const frames = p.curve.computeFrenetFrames(28, false);
      const spots = Array.from({ length: 29 }, (_, i) => p.curve.getPointAt(i / 28));
      return { k, frames, spots, dots: Array.from({ length: n }, () => { const a = Math.random() * 7, r = Math.sqrt(Math.random()) * p.r * .92; return [Math.random(), Math.cos(a) * r, Math.sin(a) * r]; }) };
    });

    this.dp = get("dot_p"); this.dx = get("dot_x"); this.da = get("dot_a"); this.dr = get("dot_r"); this.past = info.meta.dot_s ? get("dot_s") : null;
    this.nodes = this.dp.length / 3;
    this.at = new Float32Array(this.nodes);
    const spans = info.arteries.spans;
    for (const [s, n] of spans) for (let i = s + 1; i < s + n; i++) {
      const a = i * 3, b = a - 3;
      this.at[i] = this.at[i - 1] + Math.hypot(this.dp[a] - this.dp[b], this.dp[a + 1] - this.dp[b + 1], this.dp[a + 2] - this.dp[b + 2]);
    }
    const reach = spans.map(([s, n]) => this.at[s + n - 1]), sum = reach.reduce((a, b) => a + b, 0);
    this.small = spans.flatMap(([s, n], i) => Array.from({ length: Math.round(2400 * reach[i] / sum) }, () => {
      const a = Math.random() * 7, r = Math.sqrt(Math.random()) * .72;
      const u = s + Math.floor(Math.random() * (n - 1));
      return { s, e: s + n - 1, i: u, at: this.at[u], a: Math.cos(a) * r, b: Math.sin(a) * r };
    }));
  }

  // from..to is how far this beat goes; a shivering heart only trembles.
  squeeze(t) {
    if (this.shiver) { const a = wrap(t) / BEAT * 2 * Math.PI; return this.from + .012 * (Math.sin(5 * a) + Math.sin(7 * a + 1) + Math.sin(11 * a + 2)); }
    return this.from + (this.to - this.from) * this.base(t);
  }
  base(t) {
    const b = this.info.beat, x = wrap(t - this.info.ventClock) / this.info.step, i = Math.floor(x) % b.length, u = x - Math.floor(x);
    return b[i] * (1 - u) + b[(i + 1) % b.length] * u;
  }
  kick(t) { return this.shiver ? 0 : Math.sin(Math.PI * clamp(wrap(t - this.info.atrialSignal - 20) / 150)) ** 2; }
  node(i, out) {
    const c = this.c ?? 0, k = this.k ?? 0, b = i * 3;
    return out.set(this.dp[b] + this.dx[b] * c + this.da[b] * k, this.dp[b + 1] + this.dx[b + 1] * c + this.da[b + 1] * k, this.dp[b + 2] + this.dx[b + 2] * c + this.da[b + 2] * k);
  }

  cell(x, y, z) {
    const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
    return i < 0 || j < 0 || k < 0 || i >= this.NX || j >= this.NY || k >= this.NZ ? -1 : i + this.NX * j + this.NXY * k;
  }
  put(i, n) {
    const { q, NX, NY, NXY } = this;
    q[i * 3] = n % NX + Math.random() * .998; q[i * 3 + 1] = Math.floor(n / NX) % NY + Math.random() * .998; q[i * 3 + 2] = Math.floor(n / NXY) + Math.random() * .998;
    this.alive[i] = 1; this.blue[i] = this.lab[n] % 2 === 0 ? 1 : 0;
  }
  size(n, c, a) { return Math.max(.2, 1 + c * this.F.growX.v[n] * this.F.growX.s + a * this.F.growA.v[n] * this.F.growA.s); }
  seed(t) {
    this.alive.fill(0); this.free = Array.from({ length: MAX }, (_, i) => MAX - 1 - i);
    const c = this.squeeze(t), a = this.kick(t), full = this.h ** 3 / 1000 / this.share;
    for (const n of this.wet) { let m = full * this.size(n, c, a); while (this.free.length && (m >= 1 || Math.random() < m)) { this.put(this.free.pop(), n); m--; } }
    this.debt.fill(0); this.fresh = true;
  }

  // Velocity component c lives on the face between two cells, so nothing leaks through a wall.
  comp(c, x, y, z) {
    x -= c === 0 ? 1 : .5; y -= c === 1 ? 1 : .5; z -= c === 2 ? 1 : .5;
    const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
    if (i < 0 || j < 0 || k < 0 || i > this.NX - 2 || j > this.NY - 2 || k > this.NZ - 2) return 0;
    const u = x - i, v = y - j, w = z - k, b = (i + this.NX * j + this.NXY * k) * 3 + c, dy = this.NX * 3, dz = this.NXY * 3, A = this.field;
    return this.gain * ((1 - w) * ((1 - v) * ((1 - u) * A[b] + u * A[b + 3]) + v * ((1 - u) * A[b + dy] + u * A[b + dy + 3]))
      + w * ((1 - v) * ((1 - u) * A[b + dz] + u * A[b + dz + 3]) + v * ((1 - u) * A[b + dy + dz] + u * A[b + dy + dz + 3])));
  }
  step(t, dt) {
    const { f, F, q, lab, mix, h } = this;
    if (++this.steps % 6 === 0) this.balance(t);
    const c0 = this.squeeze(t), a0 = this.kick(t), dc = this.squeeze(t + dt) - c0, da = this.kick(t + dt) - a0, cm = c0 + dc / 2, am = a0 + da / 2;
    const s = dc > 1e-9 ? "S" : "D", fx = F[s + "X"], fa = F[s + "A"], mx = fx.s * dc / h, ma = fa.s * da / h;
    // The two flows are only mixed while the upper chambers squeeze. Otherwise one flow, scaled, is the same thing.
    if (Math.abs(da) > 1e-9) {
      const wet = this.wet, X = fx.v, K = fa.v;
      for (let e = 0; e < wet.length; e++) { const b = wet[e] * 3; mix[b] = X[b] * mx + K[b] * ma; mix[b + 1] = X[b + 1] * mx + K[b + 1] * ma; mix[b + 2] = X[b + 2] * mx + K[b + 2] * ma; }
      this.field = mix; this.gain = 1;
    } else { this.field = fx.v; this.gain = mx; }
    const vel = (x, y, z, o) => { const n = this.cell(x, y, z); if (n < 0 || !lab[n]) { o[0] = o[1] = o[2] = 0; return; } const j = 1 / this.size(n, cm, am); for (let c = 0; c < 3; c++) o[c] = this.comp(c, x, y, z) * j; };
    const v = [0, 0, 0];
    for (const w of this.waiting) w.length = 0;
    for (let i = 0; i < MAX; i++) {
      if (!this.alive[i]) continue;
      const b = i * 3;
      vel(q[b], q[b + 1], q[b + 2], v);
      // Fast dots take several short steps, and slide along a wall instead of stopping at it.
      const parts = Math.min(8, Math.ceil(Math.max(Math.abs(v[0]), Math.abs(v[1]), Math.abs(v[2])) / .6) || 1);
      for (let e = 0; e < parts; e++) {
        const x = q[b], y = q[b + 1], z = q[b + 2];
        if (e) vel(x, y, z, v);
        vel(x + v[0] / parts / 2, y + v[1] / parts / 2, z + v[2] / parts / 2, v);
        const X = Math.fround(x + v[0] / parts), Y = Math.fround(y + v[1] / parts), Z = Math.fround(z + v[2] / parts);
        const wet = (i, j, k) => { const n = this.cell(i, j, k); return n >= 0 && lab[n] > 0; };
        if (wet(X, Y, Z)) { q[b] = X; q[b + 1] = Y; q[b + 2] = Z; } else {
          if (wet(X, y, z)) q[b] = X;
          if (wet(q[b], Y, z)) q[b + 1] = Y;
          if (wet(q[b], q[b + 1], Z)) q[b + 2] = Z;
        }
      }
      const g = this.gateAt.get(this.cell(q[b], q[b + 1], q[b + 2]));
      if (g !== undefined) this.waiting[f.gate[g] - 1].push(i);
    }
    // Each pipe takes or gives exactly the volume the calculation says.
    const ox = f.out[s + "X"], oa = f.out[s + "A"];
    this.pipes.forEach((p, k) => {
      const ml = p.ml[s + "X"] * dc + p.ml[s + "A"] * da, wait = this.waiting[k];
      this.debt[k] += ml / this.share; this.tally[p.name] += ml;
      while (this.debt[k] >= 1 && wait.length) { const j = Math.floor(Math.random() * wait.length), i = wait[j]; wait[j] = wait.at(-1); wait.pop(); this.alive[i] = 0; this.free.push(i); this.debt[k]--; this.passed[p.name] += this.share; }
      if (this.debt[k] >= 1 && p.outflow) {
        // Some dots lag along the wall. The nearest ones leave, so the pipe carries its full volume.
        const late = [];
        for (let i = 0; i < MAX; i++) if (this.alive[i]) { const n = this.cell(q[i * 3], q[i * 3 + 1], q[i * 3 + 2]); if (lab[n] === this.pipeLabel[k] && this.toEnd[n] < 255) late.push([this.toEnd[n], i]); }
        late.sort((x, y) => x[0] - y[0]);
        for (const [d, i] of late) { if (this.debt[k] < 1) break; this.alive[i] = 0; this.free.push(i); this.debt[k]--; this.passed[p.name] += this.share; if (this.early.length < 5000) this.early.push(d); }
      }
      if (this.debt[k] <= -1) {
        const from = []; let sum = 0;
        f.cells.forEach((n, e) => { if (f.gate[e] === k + 1) { const w = -(ox[e] * dc + oa[e] * da); if (w > 0) from.push([n, sum += w]); } });
        while (this.debt[k] <= -1 && this.free.length && from.length) { const u = Math.random() * sum; this.put(this.free.pop(), from.find(c => c[1] >= u)[0]); this.debt[k]++; this.passed[p.name] -= this.share; }
      }
    });
  }

  // Dots are few, so small errors pile up. A few move from an overfull part to an underfull one on the same side.
  balance(t) {
    const c = this.squeeze(t), a = this.kick(t), want = new Float64Array(11), have = Array.from({ length: 11 }, () => []), cells = Array.from({ length: 11 }, () => []);
    for (const n of this.wet) { want[this.lab[n]] += this.size(n, c, a) * this.h ** 3 / 1000 / this.share; cells[this.lab[n]].push(n); }
    for (let i = 0; i < MAX; i++) if (this.alive[i]) have[this.lab[this.cell(this.q[i * 3], this.q[i * 3 + 1], this.q[i * 3 + 2])]]?.push(i);
    for (const side of [[1, 3, 5], [2, 4, 6]]) for (let r = 0; r < 14; r++) {
      // A side that is short overall shares the shortage, so no small part runs thin.
      const all = side.reduce((n, k) => n + have[k].length, 0) / side.reduce((n, k) => n + want[k], 0);
      const over = side.map(k => have[k].length - want[k] * all), from = over.indexOf(Math.max(...over)), to = over.indexOf(Math.min(...over));
      if (over[from] < 4 || over[to] > -4) break;
      const list = have[side[from]], j = Math.floor(Math.random() * list.length), i = list[j], room = cells[side[to]];
      list[j] = list.at(-1); list.pop(); have[side[to]].push(i);
      this.put(i, room[Math.floor(Math.random() * room.length)]);
    }
    return side => [have[side].length * this.share, want[side] * this.share];
  }

  advance(t, g, inside) {
    if (inside && !this.fresh) this.seed(t);
    if (!inside) this.fresh = false;
    if (!g) return;
    if (inside) { const k = Math.ceil(g / 9), e = g / k; for (let i = 0; i < k; i++) this.step(t + i * e, e); }
    const dc = this.squeeze(t + g) - this.squeeze(t), da = this.kick(t + g) - this.kick(t), s = dc > 1e-9 ? "S" : "D";
    this.pipes.forEach((p, k) => {
      const move = (p.ml[s + "X"] * dc + p.ml[s + "A"] * da) * 1000 / (Math.PI * p.r ** 2) / p.length;
      for (const d of this.pipeDots[k].dots) d[0] = ((d[0] + move) % 1 + 1) % 1;
    });
    // Heart arteries fill mostly while the muscle is relaxed.
    const push = g * .19 * (dc > 1e-9 ? .35 : 1.25);
    if (!this.shiver) for (const d of this.small) {
      if (this.blocked && this.past[d.i]) { if (d.at < 0) continue; d.at = -1; continue; }
      if (d.at < 0) { d.i = d.s; d.at = 0; }
      d.at += push * this.dr[d.i * 2 + 1];
      while (d.i < d.e - 1 && this.at[d.i + 1] < d.at) d.i++;
      if (d.at >= this.at[d.e]) { d.i = d.s; d.at = Math.random() * 2; }
    }
  }

  carried(key, x, y, z, out) {
    const { NX, NY, NZ, NXY } = this, G = this.F[key];
    x -= .5; y -= .5; z -= .5;
    const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
    out[0] = out[1] = out[2] = 0;
    if (i < 0 || j < 0 || k < 0 || i > NX - 2 || j > NY - 2 || k > NZ - 2) return;
    for (let e = 0; e < 8; e++) {
      const a = e & 1, b = e >> 1 & 1, c = e >> 2, w = (a ? x - i : 1 - x + i) * (b ? y - j : 1 - y + j) * (c ? z - k : 1 - z + k) * G.s, n = (i + a + NX * (j + b) + NXY * (k + c)) * 3;
      out[0] += w * G.v[n]; out[1] += w * G.v[n + 1]; out[2] += w * G.v[n + 2];
    }
  }
  draw(t, c, k, inside, arteries, eye) {
    this.c = c; this.k = k;
    const { near, piped, fine, q, h, lo, plane } = this, P = plane.normal, W = plane.constant, seen = (x, y, z) => P.x * x + P.y * y + P.z * z + W >= 0;
    near.n = piped.n = fine.n = 0;
    if (inside) {
      const X = [0, 0, 0], K = [0, 0, 0];
      for (let i = 0; i < MAX; i++) {
        if (!this.alive[i]) continue;
        const b = i * 3;
        // Skip dots clearly on the cut-away side before the costly lookup: a wall never moves this far per beat.
        if (P.x * (lo[0] + q[b] * h) + P.y * (lo[1] + q[b + 1] * h) + P.z * (lo[2] + q[b + 2] * h) + W < -this.reach) continue;
        this.carried("moveX", q[b], q[b + 1], q[b + 2], X);
        if (k > .001) this.carried("moveA", q[b], q[b + 1], q[b + 2], K); else K[0] = K[1] = K[2] = 0;
        const x = lo[0] + q[b] * h + X[0] * c + K[0] * k, y = lo[1] + q[b + 1] * h + X[1] * c + K[1] * k, z = lo[2] + q[b + 2] * h + X[2] * c + K[2] * k;
        if (seen(x, y, z)) near.add(x, y, z, this.blue[i] ? BLUE : RED, .85);
      }
    }
    for (const { k: n, frames, spots, dots } of this.pipeDots) {
      const colour = this.pipes[n].blue ? BLUE : RED;
      for (const [u, a, b] of dots) {
        const s = u * 28, i = Math.min(27, Math.floor(s)), e = s - i, A = spots[i], B = spots[i + 1], N = frames.normals[i], M = frames.binormals[i];
        const x = A.x + (B.x - A.x) * e + N.x * a + M.x * b, y = A.y + (B.y - A.y) * e + N.y * a + M.y * b, z = A.z + (B.z - A.z) * e + N.z * a + M.z * b;
        if (!inside || seen(x, y, z)) piped.add(x, y, z, colour, .9 * (1 - clamp((u - .55) / .45)), .12);
      }
    }
    if (arteries) {
      const A = new T.Vector3, B = new T.Vector3, D = new T.Vector3, N = new T.Vector3, M = new T.Vector3;
      for (const d of this.small) {
        this.node(d.i, A); this.node(d.i + 1, B);
        const len = this.at[d.i + 1] - this.at[d.i] || 1, e = clamp((d.at - this.at[d.i]) / len), r = this.dr[d.i * 2] * (1 - e) + this.dr[d.i * 2 + 2] * e;
        D.subVectors(B, A).normalize(); N.set(D.y, -D.x, 0); if (N.lengthSq() < 1e-4) N.set(1, 0, 0); N.normalize(); M.crossVectors(D, N);
        A.lerp(B, e).addScaledVector(N, d.a * r).addScaledVector(M, d.b * r);
        // Arteries lie half sunk in the muscle: step along the line of sight so it does not hide them.
        A.addScaledVector(D.subVectors(eye, A).normalize(), 2.5);
        fine.add(A.x, A.y, A.z, [1, .42, .25], 1, .25);
      }
    }
    near.flush(); piped.flush(); fine.flush();
    fine.m.size = .55; piped.m.size = 2; near.m.size = 2.1;
  }
  count() { const o = {}; for (let i = 0; i < MAX; i++) if (this.alive[i]) { const l = this.lab[this.cell(this.q[i * 3], this.q[i * 3 + 1], this.q[i * 3 + 2])]; o[l] = (o[l] || 0) + this.share; } return o; }
}
