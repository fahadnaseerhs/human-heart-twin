// A page for the browser tests only: one heart, driven by a made-up session with a real clock.
import { StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { BufferGeometry } from "three";
import { loadHeart, loadPatient, loadRhythm } from "../../../src/data/load";
import type { HeartData, RhythmData, RhythmInfo, StoryRow } from "../../../src/data/types";
import type { HeartHandle } from "../../../src/heart/engine";
import { HeartView } from "../../../src/heart/HeartView";
import type { Reading, Snapshot } from "../../../src/sim/types";

const forever = new AbortController().signal;
const root = document.getElementById("root")!;
let app: Root | null = null, heart: HeartData | null = null, rhythm: RhythmData | null = null, area = 0;
let clock = 0, last = performance.now();

const reading = (r: StoryRow): Reading => ({
  bpm: r.bpm, breathsMin: 14, airLMin: null, litresMin: r.litres_min, efPct: r.ef_pct, upper: r.upper, lower: r.lower,
});
const still = (): Snapshot => ({
  t: 0, mode: "rest", kmh: 0, patient: null, healthy: null, limit: null, stage: "steady", beatPhase: 0, breathPhase: 0,
  resting: null, chaosAt: null, healthyBeatPhase: 0, healthyBreathPhase: 0,
});

const test = {
  handle: null as HeartHandle | null,
  zoomedOut: 0,
  ready: [] as string[],
  running: true,
  snap: still(),
  async open(id: string, which: "rest" | "attack" = "rest") {
    heart = await loadHeart(id, which, forever);
    const seen = test.ready.length;
    render();
    while (test.ready.length === seen) await new Promise(requestAnimationFrame);
  },
  /** A heart file that lacks one named part. */
  async openBroken(id: string, part: string) {
    const good = await loadHeart(id, "rest", forever);
    heart = { ...good, info: { ...good.info, meta: Object.fromEntries(Object.entries(good.info.meta).filter(([k]) => k !== part)) } };
    const gone = new Set<BufferGeometry>(), { dispose } = BufferGeometry.prototype;
    BufferGeometry.prototype.dispose = function () { gone.add(this); dispose.call(this); };
    render();
    while (!document.querySelector("[role=alert]")) await new Promise(requestAnimationFrame);
    BufferGeometry.prototype.dispose = dispose;
    return gone.size;
  },
  /** One row of the patient's own story: rest, two workloads, or the attack. */
  async story(id: string, row: 0 | 1 | 2 | "attack") {
    const { story } = await loadPatient(id, forever);
    Object.assign(test.snap, { patient: reading(row === "attack" ? story.attack : story.work[row]!), mode: row === "attack" ? "attack" : row ? "exercise" : "rest", stage: row === "attack" ? "starved" : "steady" });
  },
  /** The rhythm turned chaotic `ago` seconds before this moment. */
  chaos: (ago = 0) => void Object.assign(test.snap, { mode: "worst", stage: "chaos", chaosAt: test.snap.t - ago }),
  set: (s: Partial<Snapshot>) => void Object.assign(test.snap, s),
  async rhythm(id: string | null) {
    const info = id ? (await loadPatient(id, forever)).rhythm : null;
    rhythm = info && (await loadRhythm(id!, info, forever));
    render();
    return rhythm !== null;
  },
  /** A lopsided made-up rhythm on this heart's box: `lit` says which cells are active in each frame. */
  madeUpRhythm(lit: (x: number, y: number, z: number, frame: number) => boolean, frames = 6) {
    const { lo, hi } = heart!.info.cut, dim = [20, 14, 9] as RhythmInfo["dim"], [X, Y, Z] = dim;
    const out = new Uint8Array(frames * X * Y * Z);
    for (let f = 0, i = 0; f < frames; f++) for (let z = 0; z < Z; z++) for (let y = 0; y < Y; y++) for (let x = 0; x < X; x++, i++) {
      const at = [x / X, y / Y, z / Z].map((u, k) => lo[k]! + (u + 0.5 / dim[k]!) * (hi[k]! - lo[k]!));
      if (lit(at[0]!, at[1]!, at[2]!, f)) out[i] = 255;
    }
    rhythm = { info: { version: 1, frames, ms_per_frame: 100, dim, lo, hi, loop_from: 3 }, frames: out };
    render();
  },
  pick(n: number) { area = n; render(); },
  close() { app?.unmount(); app = null; heart = rhythm = null; },
};
export type HeartTest = typeof test;
declare global { interface Window { heartTest: HeartTest } }
window.heartTest = test;

function render() {
  app ??= createRoot(root);
  app.render(
    <StrictMode>
      <HeartView heart={heart} rhythm={rhythm} area={area} snapshot={() => ({ ...test.snap })}
        onReady={(id) => test.ready.push(id)} onZoomedOut={() => test.zoomedOut++} onHandle={(h) => { test.handle = h; }} />
    </StrictMode>,
  );
}
function tick(now: number) {
  const s = (now - last) / 1000;
  last = now;
  if (test.running) {
    clock += s;
    const beats = test.snap.patient ? (test.snap.patient.bpm * s) / 60 : 0;
    Object.assign(test.snap, { t: clock, beatPhase: (test.snap.beatPhase + beats) % 1 });
  }
  requestAnimationFrame(tick);
}
render();
requestAnimationFrame(tick);
