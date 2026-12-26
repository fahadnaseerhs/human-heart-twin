// The ECG line of the live heart. When each beat comes is worked out by the live heart's equations; the shape of the
// beat, and what each shut artery does to it, are measured, not assumed: median beats from the STAFF III recordings,
// made while a balloon blocked that very artery (see ecgShape.ts). They are other people's hearts, because the scans
// this page is built on have no ECG with them.
import { ECG_FROM_MS, ECG_REST, ECG_REST_S, ECG_SHUT, ECG_TO_MS } from "./ecgShape";

export type Shut = keyof typeof ECG_SHUT;
const SPAN_MS = ECG_TO_MS - ECG_FROM_MS;
/** Where in a beat the tall wave sits: the squeeze begins there, so our beat starts there too. */
const R_AT = -ECG_FROM_MS / SPAN_MS;

/** A point of a measured line, between its samples. */
function read(line: readonly number[], at: number) {
  const x = at * (line.length - 1), i = Math.floor(x), f = x - i;
  return i < 0 ? line[0]! : i >= line.length - 1 ? line[line.length - 1]! : line[i]! * (1 - f) + line[i + 1]! * f;
}

/** Which lead of the twelve is drawn for this heart: the one in which that artery shows itself most. */
export const leadFor = (starved: Partial<Record<Shut, number>>) => {
  const worst = (Object.entries(starved) as [Shut, number][]).filter(([, v]) => v > 0.05).sort((a, b) => b[1] - a[1])[0];
  return worst ? ECG_SHUT[worst[0]].lead : "II";
};
/** How far that artery lifts the line where a doctor reads it, mV. */
export const liftOf = (key: Shut) => ECG_SHUT[key].lift;

export class EcgLine {
  mv = 0;
  /** The lead being drawn, which follows whichever artery is shut. */
  lead = "II";
  /**
   * `inBeat` runs 0 to 1 from the start of the squeeze; `starved` is how much of each artery's wall has no blood.
   * With the heart stopped the line is flat.
   */
  step(_dt: number, inBeat: number, period: number, starved: Partial<Record<Shut, number>>, stopped = false) {
    this.lead = leadFor(starved);
    if (stopped) {
      this.mv = 0;
      return;
    }
    // Only the rest between beats stretches when the pulse is slow; the waves keep their own length.
    const waves = Math.min(1, ECG_REST_S / period);
    const since = inBeat < 1 - R_AT * waves ? inBeat * period : (inBeat - 1) * period;
    const at = (since * 1000 - ECG_FROM_MS) / SPAN_MS;
    if (at < 0 || at > 1) {
      this.mv = 0;
      return;
    }
    let mv = read(ECG_REST, at);
    const lead = this.lead;
    for (const [key, how] of Object.entries(starved) as [Shut, number][])
      if (how > 0 && ECG_SHUT[key].lead === lead) mv += how * read(ECG_SHUT[key].change, at);
    this.mv = mv;
  }
}
