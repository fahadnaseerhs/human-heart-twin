// The live heart: equations with time in them, solved step by step while the page is open. Nothing here is played back.
//
// Six amounts of blood, each changing by what flows in less what flows out:
//   dV/dt = flow in - flow out     left and right lower chamber, body arteries, body veins, lung arteries, lung veins
// Each flow is a pressure difference over a resistance; a valve lets it through one way only.
// A chamber's pressure comes from its volume: P = e(t) E (V - V0) + (1 - e(t)) Pfull (exp(b x) - 1) / (exp(b) - 1).
// Wall without blood makes no force: a share f of the left chamber stays where the last filling left it (volume W), and
// only the rest squeezes, so there V is (V - f W) / (1 - f). With all of the wall starved there is no pump left.
//
// The nerves that hold blood pressure answer with their own equations, tau dx/dt = signal(t - delay) - x, and change the
// pulse, the squeeze, the small arteries and the veins [Ursino 1998; constants as in OpenCRS].
// Units: mL, mmHg, seconds.

/** The three supply areas of the left chamber's wall (AHA 2002), by wall area number. */
export const FED: Record<Territory, readonly number[]> = {
  front: [1, 2, 7, 8, 13, 14], right: [3, 4, 9, 10, 15], side: [5, 6, 11, 12, 16],
};
export type Territory = "front" | "right" | "side";
export const TERRITORIES: readonly Territory[] = ["front", "right", "side"];
export type Artery = "main" | Territory;
/** The left main artery splits into the front and the side artery. */
export const BEYOND: Record<Artery, readonly Territory[]> = { main: ["front", "side"], front: ["front"], side: ["side"], right: ["right"] };

export interface LiveInput {
  bpm: number; upper: number; lower: number;
  /** Years, for the fastest the heart can be driven. */
  age?: number;
  fullMl: number; leftMl: number;
  /** The right chamber when full. */
  rightFullMl: number;
  /** mL that each supply area pushes out in one beat at rest, measured on this heart's own shape. */
  share: Record<Territory, number>;
}

/**
 * The first minutes of a heart attack are not quiet: it hurts, and the body answers. Of 74 people seen within half an
 * hour of the onset, 68 (92%) had their nerves out of balance: too much vagus in 41 (55%), too much sympathetic in 27
 * (36%) [Webb, Adgey and Pantridge, BMJ 1972;3:89-92]. Which one follows the artery: the front wall tends to the
 * sympathetic answer, the lower wall the right artery feeds tends to the vagal one [meta-analysis, PMC10725181].
 *
 * The strengths below are fitted to what is seen at the bedside, not taken from a paper: a sympathetic start adds about
 * 20 beats a minute and 20 mmHg, a vagal start takes about as much away. How long it lasts is assumed.
 */
const SURGE = {
  /** Seconds to come up, how long the pain keeps it up, and seconds to fade once it lets go. */
  riseS: 20, holdS: 600, fadeS: 900,
  /** Sympathetic: a shorter beat, a harder squeeze and tighter vessels. */
  pulseS: 0.3, squeeze: 2.5, vessels: 4,
  /** Vagal: a longer beat and looser vessels. */
  vagalPulseS: 0.75, vagalVessels: 3,
};
/** Which answer each artery tends to bring. */
const SURGE_OF: Record<Artery, Answer> = { front: "sympathetic", main: "sympathetic", side: "sympathetic", right: "vagal" };
/** Which answer the body gives: the one this artery tends to bring, one of the two, or none. */
export type Answer = "sympathetic" | "vagal" | "none";
/** How many of 74 people seen within half an hour of the onset showed each answer [Webb 1972]. */
export const ANSWER_SHARE: Record<Answer, number> = { vagal: 0.55, sympathetic: 0.36, none: 0.08 };
export { SURGE };

export const STEP_S = 0.001;
/** Shock is called below either of these: a published bedside rule, not something we chose. */
export const SHOCK_MEAN_MMHG = 65, SHOCK_UPPER_MMHG = 90;
/** Assumed. */
export const LIVE_ASSUMED = {
  /** A wall with no blood stops squeezing with this time constant. */
  fadeS: 10,
  /** Seconds the starved wall takes to give way to the pressure inside the chamber. */
  bulgeS: 0.05,
  /** Share of its movement that such a wall loses; as in the saved attack. */
  lost: 0.95,
  /** Below this pressure the heart's own arteries can no longer hold their flow [Klabunde: 50 to 70]. */
  supplyMmhg: 60,
  /** Mean pressures in the veins at rest. */
  bodyVein: 5, lungVein: 10,
  /** The fastest a heart is driven is about 220 less the person's age; this age stands in when none is known. */
  age: 60,
  /** The pain of the attack and the body's answer to it. */
  surge: SURGE,
  /** The heart stops once its own muscle has been this short of oxygen for this long. */
  stopS: 20,
  /** The pump is said to have failed after `failS` seconds with a mean pressure under this. */
  failMmhg: 30, failS: 10,
} as const;

const V0 = 10, BEND = 3, VALVE = 0.01;
const VEINS = 56.07, LUNG_ARTERIES = 16.56, LUNG_VEINS = 25.37, R_VEINS = 0.008, R_LUNG = 0.112, R_LUNG_VEINS = 0.008;
const NERVE = {
  centre: 92, slope: 11.76, low: 2.52, high: 47.78, tauP: 2.076, tauZ: 0.8, // pressure sensors in the neck
  far: 2.1, zero: 16.11, max: 80, min: 2.66, k: 0.0675, // nerves that speed up and tighten
  slowZero: 3.2, slowFar: 6.3, slowMid: 25, slowK: 7.06, // the nerve that slows the pulse
};
/** The resistances of four beds side by side: at no nerve signal, and per unit of it. */
const BEDS = [[2.49, 0.695], [1.655, 1.94], [5.27, 2.47], [3.51, 4.47]] as const;
const bedResistance = (s: number) => 1 / BEDS.reduce((sum, [r, g]) => sum + 1 / (r + g * s), 0);
const VEIN_SQUEEZE = 28.29 + 74.21 + 28.29 + 265.4;
const PULSE_FAST = 0.13, PULSE_SLOW = 0.09;

/** Seconds of delay and time constant of each answer. */
const ANSWER = { squeeze: [2, 8], vessels: [2, 2], veins: [5, 20], fast: [2, 2], slow: [0.2, 1.5] } as const;
const SAMPLE = 10; // the nerve signals are kept every 10 steps
const KEEP = 600; // 6 s of them

import { deadShare } from "./damage";
import { type Breath, HEART_STOP_MMHG, Oxygen } from "./oxygen";

export interface Beat {
  bpm: number; fullMl: number; leftMl: number; pumpedMl: number; efPct: number; litresMin: number;
  upper: number; lower: number; mean: number;
  /** Mean pressure in the lung veins. When it rises, water seeps into the lungs. */
  lungMmhg: number;
  /** Oxygen, breathing and the brain, from the equations in oxygen.ts. */
  air: Breath;
}

interface Fit { El: number; Er: number; Pl: number; Pr: number; Rs: number; Ca: number }
type Signals = { s0: number; v0: number };

/** How hard the muscle is squeezing, 0 to 1. */
function effort(t: number, period: number) {
  const up = 0.3 * Math.sqrt(period / 0.9), down = up / 2;
  return t < up ? (1 - Math.cos((Math.PI * t) / up)) / 2 : t < up + down ? (1 + Math.cos((Math.PI * (t - up)) / down)) / 2 : 0;
}
const bend = Math.exp(BEND) - 1;
const passive = (v: number, full: number, p: number) => (p * (Math.exp((BEND * (v - V0)) / (full - V0)) - 1)) / bend;
const passiveSlope = (v: number, full: number, p: number) => (p * BEND * Math.exp((BEND * (v - V0)) / (full - V0))) / bend / (full - V0);
const spread = (f: number) => Math.log(Math.max(f, NERVE.min) - NERVE.min + 1);

export class LiveHeart {
  readonly input: LiveInput;
  /** Seconds since the start. */
  t = 0;
  /** Seconds into this beat, and its length. */
  inBeat = 0;
  period: number;
  beats = 0;
  /** The last whole beat. */
  beat!: Beat;
  shut: Record<Artery, boolean> = { main: false, front: false, side: false, right: false };
  /** Seconds each area has been without blood, and the share of it that has died for good. */
  starvedFor: Record<Territory, number> = { front: 0, side: 0, right: 0 };
  dead: Record<Territory, number> = { front: 0, side: 0, right: 0 };
  /** True once the heart has stopped beating, with the second it happened. */
  stoppedAt: number | null = null;
  /**
   * The second the rhythm broke into chaos, if it has. Nothing here predicts that: it is partly chance, and the page
   * offers it as a possibility with its published chance. While it lasts the muscle quivers and pumps nothing.
   */
  fibrillatingAt: number | null = null;
  /**
   * True while the blood pressure is too low to keep the body going: a mean under 65 mmHg or an upper number under 90,
   * which is how shock is called at the bedside.
   */
  shock = false;
  /** How much of each supply area has stopped, 0 to 1. */
  readonly stopped: Record<Territory, number> = { front: 0, right: 0, side: 0 };
  /** Strength of the muscle that still has open arteries, 0 to 1. */
  strength = 1;
  /** When the pump failed, or null. */
  failedAt: number | null = null;
  /** Pressure in the body's arteries now. */
  pressure = 0;
  leftMl = 0;

  private fit: Fit;
  private rest: Signals = { s0: 0, v0: 0 };
  private readonly period0: number;
  private nerves = false;
  private vl: number; private vr: number; private va: number; private vv: number; private pa: number; private pv: number;
  private felt: number;
  private squeeze = 0; private tight = 0; private veins = 0; private fast = 0; private slow = 0;
  private readonly fs = new Float64Array(KEEP); private readonly fv = new Float64Array(KEEP);
  private n = 0;
  private mean: number;
  private low = 0;
  private now = { full: 0, tight: Infinity, upper: 0, lower: Infinity, sum: 0, lung: 0, s: 0, v: 0, steps: 0, samples: 0 };

  /** Share of one resting beat's blood that is lost with the stopped wall. */
  lost = 0;
  /** Where the last filling left the wall: the full volume of the last beat. */
  /** How far the starved wall has been pushed out, as a volume per whole wall. */
  private bulge: number;
  private readonly stroke: number;
  private readonly base: number;

  constructor(input: LiveInput) {
    this.stroke = input.fullMl - input.leftMl;
    // The three areas together cannot push out more than the whole chamber does.
    const all = input.share.front + input.share.right + input.share.side, fit = Math.min(1, this.stroke / Math.max(all, 1e-9));
    input = { ...input, share: { front: input.share.front * fit, right: input.share.right * fit, side: input.share.side * fit } };
    this.input = input;
    this.base = Math.max(0, this.stroke - input.share.front - input.share.right - input.share.side);
    const { bpm, upper, lower, fullMl, leftMl, rightFullMl } = input, stroke = fullMl - leftMl;
    this.period = this.period0 = 60 / bpm;
    this.mostBpm = Math.max(bpm, 220 - (input.age ?? LIVE_ASSUMED.age));
    const mean = lower + (upper - lower) / 3, flow = stroke / this.period;
    this.mean = this.felt = mean;
    this.fit = {
      El: (0.9 * upper) / (leftMl - V0), Er: 25 / Math.max(5, rightFullMl - stroke - V0), Pl: LIVE_ASSUMED.lungVein, Pr: LIVE_ASSUMED.bodyVein,
      Rs: (mean - LIVE_ASSUMED.bodyVein) / flow, Ca: stroke / (upper - lower),
    };
    this.vl = this.bulge = fullMl; this.vr = rightFullMl;
    this.va = this.fit.Ca * mean; this.vv = VEINS * LIVE_ASSUMED.bodyVein;
    this.pa = LUNG_ARTERIES * (LIVE_ASSUMED.lungVein + flow * R_LUNG); this.pv = LUNG_VEINS * LIVE_ASSUMED.lungVein;
  }

  /** This heart, ready to run. The page takes `settling` in small slices instead, so that it stays quick to touch. */
  static ready(input: LiveInput) {
    const heart = new LiveHeart(input);
    const work = heart.settling();
    while (!work.next().done);
    return heart;
  }

  /** Finds the strengths, stiffnesses and resistances with which this heart, at rest, does what was measured. */
  *settling() {
    const { upper, lower, fullMl, leftMl, rightFullMl } = this.input, { fit } = this;
    const rightLeft = Math.max(V0 + 5, rightFullMl - (fullMl - leftMl));
    const toward = (x: number, by: number, power = 1) => x * Math.min(1.5, Math.max(0.67, by)) ** power;
    for (let round = 0; round < 120; round++) {
      for (let k = 0; k < 4; k++) this.oneBeat();
      yield;
      const b = this.beat;
      fit.El = toward(fit.El, (b.leftMl - V0) / (leftMl - V0), 0.6);
      fit.Rs = toward(fit.Rs, upper / b.upper, 0.8);
      const ca = toward(fit.Ca, (b.upper - b.lower) / (upper - lower), 0.6);
      this.va *= ca / fit.Ca;
      fit.Ca = ca;
      fit.Er = toward(fit.Er, (this.rightLeft - V0) / (rightLeft - V0), 0.4);
      fit.Pr = toward(fit.Pr, this.rightFull / rightFullMl, 1.5);
      fit.Pl = toward(fit.Pl, LIVE_ASSUMED.lungVein / b.lungMmhg, 0.4);
      this.vv += 0.3 * VEINS * (LIVE_ASSUMED.bodyVein - this.vv / VEINS);
      const miss = Math.max(Math.abs(b.fullMl - fullMl), Math.abs(b.leftMl - leftMl), Math.abs(b.upper - upper), Math.abs(b.lower - lower));
      if (round > 5 && miss < 0.3) break;
      this.settled = miss < 2;
    }
    for (let k = 0; k < 8; k++) this.oneBeat();
    this.rest = { s0: this.signals.s, v0: this.signals.v };
    this.fs.fill(this.rest.s0); this.fv.fill(this.rest.v0);
    this.nerves = true;
    this.t = this.beats = 0;
    // Copying leaves the oxygen behind, because a copy of it would lose its own equations; it starts afresh instead.
    this.start = structuredClone({ ...this, start: null, oxygen: null });
  }
  /** The equations at rest give what was measured. False: this heart's measurements do not fit together. */
  settled = true;
  private start: object | null = null;
  /** Shuts or opens one artery. */
  turn(artery: Artery, shut: boolean) {
    this.shut[artery] = shut;
  }

  /** Breaks the rhythm into chaos. The muscle quivers, pumps nothing, and starves itself in the ordinary way. */
  breakRhythm() {
    if (this.stoppedAt === null) this.fibrillatingAt ??= this.t;
  }
  /** Back to this heart at rest, with every artery open. */
  restart() {
    Object.assign(this, structuredClone({ ...this.start, start: null }), { start: this.start, oxygen: new Oxygen() });
    this.awake = true;
    this.surge = { sympathetic: 0, vagal: 0 };
    this.hurtFor = 0;
    this.stoppedAt = null;
    this.fibrillatingAt = null;
    this.outOfAir = 0;
  }
  private rightFull = 0; private rightLeft = 0; private signals = { s: 0, v: 0 };
  private right = { full: 0, left: Infinity };
  private oneBeat() {
    const n = this.beats;
    while (this.beats === n) this.step();
  }

  /** The late signal from `seconds` ago. */
  private late(of: Float64Array, seconds: number) {
    return of[(this.n - 1 - Math.round(seconds / (STEP_S * SAMPLE)) + 2 * KEEP) % KEEP]!;
  }

  private answer(p: number, dt: number) {
    const { rest, fs, fv } = this, N = NERVE;
    this.felt += (dt * (p - this.felt)) / N.tauP;
    const e = Math.exp((this.felt + (N.tauZ * (p - this.felt)) / N.tauP - N.centre) / N.slope);
    const sensed = (N.low + N.high * e) / (1 + e);
    const s = spread(Math.min(N.max, N.far + (N.zero - N.far) * Math.exp(-N.k * sensed)));
    const u = Math.exp((sensed - N.slowMid) / N.slowK), v = (N.slowZero + N.slowFar * u) / (1 + u);
    this.now.s += s;
    this.now.v += v;
    this.now.samples++;
    if (!this.nerves) return;
    fs[this.n % KEEP] = s;
    fv[this.n % KEEP] = v;
    this.n++;
    const go = (x: number, of: Float64Array, zero: number, [delay, tau]: readonly [number, number]) => x + (dt * (this.late(of, delay) - zero - x)) / tau;
    this.squeeze = go(this.squeeze, fs, rest.s0, ANSWER.squeeze);
    this.tight = go(this.tight, fs, rest.s0, ANSWER.vessels);
    this.veins = go(this.veins, fs, rest.s0, ANSWER.veins);
    this.fast = go(this.fast, fs, rest.s0, ANSWER.fast);
    this.slow = go(this.slow, fv, rest.v0, ANSWER.slow);
  }

  /** Oxygen in the blood, the brain and the body. */
  oxygen = new Oxygen();
  /** False once the brain has too little oxygen to keep the person conscious. */
  awake = true;

  /** The fastest this heart can be driven, beats a minute. */
  readonly mostBpm: number;
  /** How strong the sympathetic and the vagal answer to the pain are now, 0 to 1. */
  surge = { sympathetic: 0, vagal: 0 };
  /**
   * Which answer this body gives to the pain. Null means the one the shut artery tends to bring, which is the usual
   * case; a person may give either, or none, so the page can be told to use one.
   */
  painAnswer: Answer | null = null;
  /** Seconds since the attack began, for the pain. */
  private hurtFor = 0;
  private outOfAir = 0;
  private count = 0;
  /** One thousandth of a second. */
  step(dt = STEP_S) {
    const { fit, input, rest, now, stopped } = this, A = LIVE_ASSUMED;
    // Muscle without blood fades; the rest weakens when the pressure can no longer push blood through its arteries.
    let gone = 0, still = 1;
    for (const k of TERRITORIES) {
      const off = this.shut[k] || (k !== "right" && this.shut.main) ? 1 : 0;
      stopped[k] += (dt * (off - stopped[k])) / A.fadeS;
      // Muscle without blood first stops working and can come back; after twenty minutes it begins to die for good.
      this.starvedFor[k] = off ? this.starvedFor[k] + dt : this.starvedFor[k];
      this.dead[k] = Math.max(this.dead[k], deadShare(this.starvedFor[k]));
      gone += A.lost * Math.max(stopped[k], this.dead[k]) * input.share[k];
      still = Math.min(still, stopped[k]);
    }
    // The base of the heart moves with its walls. It stops only when all of them have.
    gone += A.lost * still * this.base;
    const f = this.lost = Math.min(A.lost, gone / this.stroke);
    // The starved wall still gives way to the pressure in the chamber instead of holding its shape: it is pushed out in
    // the same beat that the living wall squeezes [two-compartment wall, PMC9130776]. It carries no force of its own, so
    // it settles where its own stretch alone balances the pressure.
    const live = (this.vl - f * this.bulge) / (1 - f);
    const supply = Math.min(1, Math.max(0, (this.mean - this.pv / LUNG_VEINS) / A.supplyMmhg));
    this.strength += (dt * (supply - this.strength)) / A.fadeS;

    // The heart's own muscle needs oxygen to beat at all. Starved of it, the beat stops.
    const muscle = this.oxygen.breath.heartMmhg;
    this.outOfAir = muscle < HEART_STOP_MMHG ? this.outOfAir + dt : 0;
    if (this.outOfAir >= A.stopS) this.stoppedAt ??= this.t;
    this.pain(dt);
    const e = this.stoppedAt === null && this.fibrillatingAt === null ? effort(this.inBeat, this.period) : 0;
    const drive = this.squeeze + A.surge.squeeze * this.surge.sympathetic;
    const El = fit.El * this.strength * (1 + (0.475 * drive) / (1.4 + 0.475 * rest.s0));
    const Er = fit.Er * this.strength * (1 + (0.282 * drive) / (0.7 + 0.282 * rest.s0));
    const Pl = e * El * (live - V0) + (1 - e) * passive(live, input.fullMl, fit.Pl);
    // How fast this pressure rises with volume. The valves use it so that a stiff chamber does not overshoot in one step.
    const stiff = (dt * (e * El + (1 - e) * passiveSlope(live, input.fullMl, fit.Pl))) / (1 - f);
    const Pr = e * Er * (this.vr - V0) + (1 - e) * passive(this.vr, input.rightFullMl, fit.Pr);
    const Pa = this.va / fit.Ca, Pv = (this.vv + VEIN_SQUEEZE * this.veins) / VEINS, Pq = this.pa / LUNG_ARTERIES, Pw = this.pv / LUNG_VEINS;
    const squeezed = this.tight + A.surge.vessels * this.surge.sympathetic - A.surge.vagalVessels * this.surge.vagal;
    const R = (fit.Rs * bedResistance(Math.max(0, rest.s0 + squeezed))) / bedResistance(rest.s0);

    const out = Math.max(0, (Pl - Pa) / (VALVE + stiff)), body = (Pa - Pv) / R, back = Math.max(0, (Pv - Pr) / R_VEINS);
    const lung = Math.max(0, (Pr - Pq) / VALVE), through = (Pq - Pw) / R_LUNG, fill = Math.max(0, (Pw - Pl) / (R_LUNG_VEINS + stiff));
    this.vl += dt * (fill - out);
    this.va += dt * (out - body);
    this.vv += dt * (body - back);
    this.vr += dt * (back - lung);
    this.pa += dt * (lung - through);
    this.pv += dt * (through - fill);
    if (f > 0) {
      const inside = e * El * (live - V0) + (1 - e) * passive(live, input.fullMl, fit.Pl);
      const give = passiveSlope(this.bulge, input.fullMl, fit.Pl);
      this.bulge += (dt * (inside - passive(this.bulge, input.fullMl, fit.Pl))) / (give * A.bulgeS);
      this.bulge = Math.min(input.fullMl * 1.6, Math.max(V0, this.bulge));
    }
    this.pressure = Pa;
    this.leftMl = this.vl;
    this.mean += (dt * (Pa - this.mean)) / 2;
    // The blood that reaches the body carries the oxygen; the pressure in the lung veins decides how well it is loaded.
    this.oxygen.step(dt, (body * 60) / 1000, this.mean, Pw);
    this.awake = this.oxygen.breath.awake;
    if (++this.count % SAMPLE === 0) this.answer(Pa, dt * SAMPLE);

    now.full = Math.max(now.full, this.vl); now.tight = Math.min(now.tight, this.vl);
    now.upper = Math.max(now.upper, Pa); now.lower = Math.min(now.lower, Pa);
    this.right.full = Math.max(this.right.full, this.vr); this.right.left = Math.min(this.right.left, this.vr);
    now.sum += Pa; now.lung += Pw; now.steps++;

    this.t += dt;
    this.shock = this.mean < SHOCK_MEAN_MMHG || (this.beat?.upper ?? Pa) < SHOCK_UPPER_MMHG;
    this.low = this.nerves && this.mean < A.failMmhg ? this.low + dt : 0;
    if (this.low >= A.failS) this.failedAt ??= this.t;
    else if (!this.low) this.failedAt = null;
    this.inBeat += dt;
    if (this.inBeat >= this.period) this.endBeat();
  }

  private endBeat() {
    const { now, period } = this, pumped = now.full - now.tight;
    this.beat = {
      bpm: this.stoppedAt === null && this.fibrillatingAt === null ? 60 / period : 0, fullMl: now.full, leftMl: now.tight, pumpedMl: pumped, efPct: (100 * pumped) / now.full, litresMin: (pumped * 60) / period / 1000,
      upper: now.upper, lower: now.lower, mean: now.sum / now.steps, lungMmhg: now.lung / now.steps,
      air: this.oxygen.breath,
    };
    this.rightFull = this.right.full; this.rightLeft = this.right.left;
    this.right = { full: 0, left: Infinity };
    const samples = Math.max(1, now.samples);
    this.signals = { s: now.s / samples, v: now.v / samples };
    this.now = { full: 0, tight: Infinity, upper: 0, lower: Infinity, sum: 0, lung: 0, s: 0, v: 0, steps: 0, samples: 0 };
    this.inBeat -= period;
    this.beats++;
    const pain = -LIVE_ASSUMED.surge.pulseS * this.surge.sympathetic + LIVE_ASSUMED.surge.vagalPulseS * this.surge.vagal;
    this.period = Math.min(2, Math.max(60 / this.mostBpm, this.period0 - PULSE_FAST * this.fast + PULSE_SLOW * this.slow + pain));
  }

  /**
   * Jumps ahead by `seconds`, for the hours over which muscle dies. Between a minute after the artery shuts and the
   * next measured point nothing in the circulation changes quickly: only how much muscle has died. So the clock and the
   * dying are moved on, and then the equations are run properly for half a minute to find where the heart now sits.
   * Nothing is skipped while the heart is still settling, within a minute of a change, or once it has stopped.
   */
  jump(seconds: number) {
    if (this.stoppedAt !== null || this.fibrillatingAt !== null) return this.run(Math.min(seconds, 60));
    const settle = Math.min(30, seconds), skipped = seconds - settle;
    for (const k of TERRITORIES) if (this.shut[k] || (k !== "right" && this.shut.main)) this.starvedFor[k] += skipped;
    // The pain is not quick, so it is carried through the skipped time a second at a time instead of being lost.
    for (let left = skipped; left > 0; left -= 1) this.pain(Math.min(1, left));
    this.t += skipped;
    this.run(settle);
  }

  /**
   * The pain of the attack, and the body's answer to it. It comes up in seconds, holds while the attack is fresh, and
   * fades after that; both answers can be on at once, pulling against each other, as they do in a person.
   */
  private pain(dt: number) {
    const A = LIVE_ASSUMED, shutNow = (Object.keys(this.shut) as Artery[]).filter((k) => this.shut[k]);
    if (!this.nerves) {
      this.surge = { sympathetic: 0, vagal: 0 }; // the answer to pain is a nerve answer too
      return;
    }
    this.hurtFor = shutNow.length ? this.hurtFor + dt : 0;
    for (const which of ["sympathetic", "vagal"] as const) {
      const gives = this.painAnswer === null ? shutNow.some((k) => SURGE_OF[k] === which) : this.painAnswer === which;
      const want = shutNow.length && gives && this.hurtFor < A.surge.holdS ? 1 : 0;
      const now = this.surge[which];
      this.surge[which] = now + (dt * (want - now)) / (want > now ? A.surge.riseS : A.surge.fadeS);
    }
  }

  /** Runs the equations on by `seconds`. */
  run(seconds: number) {
    for (let n = Math.round(seconds / STEP_S); n > 0; n--) this.step();
  }
}
