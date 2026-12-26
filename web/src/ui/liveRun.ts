// Runs the live heart while its part of the page is in view, and keeps the last seconds for the graphs.
import { useEffect, useState } from "react";
import type { HeartData, Patient } from "../data/types";
import { wallShares } from "../heart/shares";
import { EcgLine } from "../sim/ecg";
import { LiveHeart, STEP_S, TERRITORIES, type Answer, type Artery, type Beat, type LiveInput } from "../sim/live";
import { oddsBy } from "../sim/rhythmRisk";
import type { Snapshot } from "../sim/types";
import { restingBeat } from "./restingBeat";

const FAST_S = 0.01, FAST_KEEP = 2500, SLOW_KEEP = 300;
const MEMORY = new Map<string, LiveRun>();

/** What the page shows a few times a second. */
export interface Now {
  t: number;
  beat: Beat;
  /** Breaths a minute, from the breathing equations. */
  breathsMin: number;
  /** How full of oxygen the blood is, per cent; null when no blood is moving, so there is nothing to read. */
  saturation: number | null;
  /** True while the blood pressure is too low to feed the organs, and while the person is still conscious. */
  shock: boolean;
  awake: boolean;
  /** Seconds since the heart stopped beating; null while it beats. */
  stoppedFor: number | null;
  /** Seconds since the rhythm broke into chaos; null while it holds. */
  chaosFor: number | null;
  /** The chance that the rhythm has broken by now, in words, from the published figures. */
  chaosOdds: string;
  /** The largest share of one artery's wall that has died for good, 0 to 1. */
  dead: number;
  /** Which of the twelve leads the ECG shows. */
  lead: string;
  /** Seconds since the first artery was shut; null while all are open. */
  shutFor: number | null;
  /** Seconds from shutting to the moment the pump failed; null while it has not. */
  failedAfter: number | null;
}

export class LiveRun {
  readonly heart: LiveHeart;
  private readonly ecg = new EcgLine();
  private shutAt: number | null = null;
  /** Seconds, mV and mmHg, a hundred times a second. */
  readonly fast: [number[], number[], number[]] = [[], [], []];
  /** Seconds, beats a minute and per cent pumped out, once a second. */
  readonly slow: [number[], number[], number[]] = [[], [], []];

  constructor(input: LiveInput) {
    this.heart = new LiveHeart(input);
  }
  /** Breaks the rhythm into chaos, which the page offers as a possibility. */
  breakRhythm() {
    this.heart.breakRhythm();
  }
  /** Which answer this body gives to the pain: null for the one the shut artery tends to bring. */
  setAnswer(answer: Answer | null) {
    this.heart.painAnswer = answer;
  }
  turn(artery: Artery, shut: boolean) {
    const { heart } = this;
    heart.turn(artery, shut);
    this.shutAt = Object.values(heart.shut).some(Boolean) ? (this.shutAt ?? heart.t) : null;
  }
  restart() {
    this.heart.restart();
    this.shutAt = null;
    this.ecg.mv = 0;
    for (const list of [...this.fast, ...this.slow]) list.length = 0;
  }
  /** Lets `seconds` of the heart's life pass at once, for the hours over which muscle dies. */
  jump(seconds: number) {
    this.heart.jump(seconds);
    const { slow, heart } = this;
    slow[0].push(heart.t); slow[1].push(heart.beat.bpm); slow[2].push(heart.beat.efPct);
    for (const list of this.fast) list.length = 0;
  }
  run(seconds: number) {
    const { heart, ecg, fast, slow } = this, steps = Math.round(FAST_S / STEP_S);
    for (let n = Math.round(seconds / FAST_S); n > 0; n--) {
      // The ECG follows whichever artery is shut: the left main has its own measured shape, so it is not counted twice.
      const starved = heart.shut.main
        ? { main: Math.max(...TERRITORIES.map((k) => heart.stopped[k])) }
        : Object.fromEntries(TERRITORIES.map((k) => [k, heart.stopped[k]]));
      for (let k = 1; k <= steps; k++) {
        heart.step();
        if (k % 2 === 0) ecg.step(2 * STEP_S, heart.inBeat / heart.period, heart.period, starved, heart.stoppedAt !== null, heart.fibrillatingAt !== null);
      }
      fast[0].push(heart.t); fast[1].push(ecg.mv); fast[2].push(heart.pressure);
      if (!slow[0].length || heart.t - slow[0].at(-1)! >= 1) {
        slow[0].push(heart.t); slow[1].push(heart.beat.bpm); slow[2].push(heart.beat.efPct);
      }
    }
    for (const list of fast) if (list.length > FAST_KEEP) list.splice(0, list.length - FAST_KEEP);
    for (const list of slow) if (list.length > SLOW_KEEP) list.splice(0, list.length - SLOW_KEEP);
  }
  now(): Now {
    const { heart, shutAt } = this, failed = heart.failedAt;
    const gone = failed === null ? null : heart.t - failed;
    void gone;
    return {
      t: heart.t, beat: heart.beat, breathsMin: heart.beat.air.breathsMin,
      saturation: heart.beat.litresMin < 0.3 ? null : heart.beat.air.saturation,
      shock: heart.shock, awake: heart.awake,
      stoppedFor: heart.stoppedAt === null ? null : heart.t - heart.stoppedAt,
      chaosFor: heart.fibrillatingAt === null ? null : heart.t - heart.fibrillatingAt,
      chaosOdds: oddsBy(shutAt === null ? 0 : heart.t - shutAt),
      dead: Math.max(...TERRITORIES.map((k) => heart.dead[k])),
      lead: this.ecg.lead,
      shutFor: shutAt === null ? null : heart.t - shutAt,
      failedAfter: failed === null || shutAt === null ? null : failed - shutAt,
    };
  }
  /** For the drawn heart. */
  snapshot(row: Parameters<typeof restingBeat>[0]): Snapshot {
    const { heart } = this, { beat: b, stopped } = heart;
    return {
      ...restingBeat(row, heart.t), beatPhase: heart.inBeat / heart.period, shut: { ...stopped, lost: heart.lost },
      patient: { bpm: b.bpm, breathsMin: 0, airLMin: null, litresMin: b.litresMin, efPct: b.efPct, upper: b.upper, lower: b.lower },
    };
  }
}

/** The live heart of this patient, once its strengths have been found; that takes about a second, in short slices. */
export function useLiveRun(heart: HeartData | null, patient: Patient): { run: LiveRun | null; error: string } {
  const [made, setMade] = useState<{ of: HeartData; run: LiveRun | null } | null>(null);
  useEffect(() => {
    if (!heart) return;
    let timer = 0;
    const give = (run: LiveRun | null) => setMade({ of: heart, run });
    const begin = () => {
      const m = patient.card.measured, rest = patient.story.work[0]!;
      const input: LiveInput = {
        bpm: rest.bpm, upper: rest.upper, lower: rest.lower, fullMl: rest.full_ml, leftMl: rest.left_ml, rightFullMl: m.rv_edv_ml,
        share: wallShares(heart),
      };
      const key = JSON.stringify(input), known = MEMORY.get(key);
      if (known) {
        known.restart();
        return give(known);
      }
      const run = new LiveRun(input), work = run.heart.settling();
      const slice = () => {
        const until = performance.now() + 12;
        while (performance.now() < until) if (work.next().done) {
          if (!run.heart.settled) return give(null); // these measurements do not fit together
          MEMORY.set(key, run);
          return give(run);
        }
        timer = window.setTimeout(slice);
      };
      slice();
    };
    timer = window.setTimeout(() => {
      try {
        begin();
      } catch (e) {
        console.error(e);
        give(null);
      }
    });
    return () => clearTimeout(timer);
  }, [heart, patient]);
  const own = made && made.of === heart ? made : null;
  return { run: own?.run ?? null, error: own && !own.run ? "The live simulation cannot be started from this heart's file." : "" };
}
