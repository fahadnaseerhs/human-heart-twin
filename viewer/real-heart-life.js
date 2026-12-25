// What the heart is living through: rest, work, a heart attack, or the worst case.
// Volumes and pressures come from the project's circulation model (story in the heart file);
// the ECG and the pulse wave are typical shapes drawn in step with the beat. Nothing here is recorded.
const BEAT = 900, STEP = 4, KEEP = 1500;
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const wrap = x => (x % BEAT + BEAT) % BEAT;
const ease = (x, a, b) => { const u = clamp((x - a) / (b - a)); return u * u * (3 - 2 * u); };
const bump = (x, at, w) => Math.exp(-(((x - at) / w) ** 2));
const FALLEN = 12; // mmHg left in the pipes once the heart no longer pumps, typical

export class Life {
  constructor(info, story) {
    this.info = info; this.story = story;
    this.mode = "rest"; this.level = 0; this.hurt = 0; this.clock = 0; this.since = 0;
    this.trace = { ecg: new Float32Array(KEEP), pressure: new Float32Array(KEEP), volume: new Float32Array(KEEP), n: 0, step: STEP, keep: KEEP };
    this.left = 0;
    this.now = story ? { ...story.work[0] } : null;
  }
  get beating() { return this.mode !== "worst"; }
  target() {
    const s = this.story;
    if (this.mode === "attack" || this.mode === "worst") return s.attack;
    if (this.mode !== "work") return s.work[0];
    const i = Math.min(1, Math.floor(this.level)), u = this.level - i, a = s.work[i], b = s.work[i + 1];
    return Object.fromEntries(Object.keys(a).map(k => [k, a[k] * (1 - u) + b[k] * u]));
  }
  set(mode, level = this.level) {
    if (mode !== this.mode) this.since = this.clock;
    this.mode = mode; this.level = clamp(level, 0, 2);
    if (mode === "rest" || mode === "work") this.hurt = 0;
  }
  // The drawn heart changes size in step with the volumes: 0 is the scan's full shape, 1 its squeezed shape.
  reach(attackShape) {
    if (!this.story) return [0, 1];
    if (attackShape) return this.beating ? [0, 1] : [.18, .18];
    const r = this.story.work[0], sv = r.full_ml - r.left_ml;
    return [(r.full_ml - this.now.full_ml) / sv, (r.full_ml - this.now.left_ml) / sv];
  }
  // A faster beat mostly shortens the resting part, so the two parts of the beat run at different speeds.
  pace(t) {
    if (!this.now) return 1;
    const T = 60000 / this.now.bpm, squeeze = 400 * Math.sqrt(T / BEAT);
    return wrap(t - this.info.ventClock + 60) < 400 ? 400 / squeeze : 500 / Math.max(120, T - squeeze);
  }
  ecg(t) {
    if (!this.beating) {
      const c = this.clock / 1000, fade = .35 + .65 * Math.exp(-(this.clock - this.since) / 25000);
      return fade * (.34 * Math.sin(c * 31 + 1.7 * Math.sin(c * 2.3)) + .22 * Math.sin(c * 43 + 2.1 * Math.sin(c * 3.1)) + .12 * Math.sin(c * 19));
    }
    const p = wrap(t - this.info.atrialSignal + 300) - 300, x = wrap(t - this.info.ventClock + 300) - 300;
    const lift = this.hurt * .42 * ease(x, 12, 60) * (1 - ease(x, 230, 340));
    return .13 * bump(p, 25, 24) - .1 * bump(x, -28, 9) + (1 - .35 * this.hurt) * bump(x, 0, 11) - .22 * bump(x, 26, 10) + .27 * bump(x, 235, 46) + lift;
  }
  pressure(t) {
    const { upper, lower } = this.now;
    if (!this.beating) return FALLEN + Math.max(0, (upper * 2 + lower * 4) / 6 - FALLEN) * Math.exp(-(this.clock - this.since) / 2600);
    const x = wrap(t - this.info.ventClock - 55);
    const up = ease(x, 0, 120), notch = .07 * bump(x, 285, 20) - .05 * bump(x, 262, 13);
    return lower + (upper - lower) * clamp(up * (x < 150 ? 1 : Math.exp(-(x - 150) / 330) * (1 - ease(x, 700, 899) * .9)) + notch, 0, 1);
  }
  // One drawn frame: g is heart time in the beat's own milliseconds, ms is slowed real time.
  advance(ms, seconds, t, base) {
    if (!this.story) return;
    const goal = this.target(), k = 1 - Math.exp(-seconds / 1.3);
    for (const q in goal) if (typeof goal[q] === "number") this.now[q] += (goal[q] - this.now[q]) * k;
    if (this.mode === "attack" || this.mode === "worst") this.hurt = Math.min(1, this.hurt + seconds / 7);
    const n = this.trace, rate = this.pace(t);
    if (!n.n) this.left += KEEP * STEP; // start with a full screen
    this.left += ms;
    while (this.left >= STEP) {
      this.left -= STEP; this.clock += STEP;
      const at = t - this.left * rate, i = n.n++ % KEEP;
      n.ecg[i] = this.ecg(at); n.pressure[i] = this.pressure(at);
      n.volume[i] = this.beating ? this.now.full_ml - (this.now.full_ml - this.now.left_ml) * base(at) : this.now.full_ml;
    }
  }
  get vitals() {
    const v = this.now;
    if (!v) return null;
    if (this.beating) return { ...v, beating: true };
    const p = this.pressure(0);
    return { ...v, beating: false, bpm: 0, upper: p, lower: p, litres_min: 0, pumped_ml: 0, ef_pct: 0 };
  }
}
