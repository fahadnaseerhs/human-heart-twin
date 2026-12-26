// Turns the present moment into the words and numbers of the page. Pure, so that each number has one place where its
// source is decided. A value that assumptions.ts lists is called assumed here, even inside the simulated worst case.
import type { Card } from "../data/types";
import type { Panel } from "../sim/session";
import type { Person, Snapshot } from "../sim/types";
import type { SourceKind } from "./SourceTag";

export const NO_SIMULATION = "Exercise simulation not available for this patient";
export const NOT_AVAILABLE = "not available";
export const ABOVE_RANGE = "Above this simulation's range";

/** Which of the person's values someone has typed. */
export interface Typed {
  age?: boolean;
  restBpm?: boolean;
}

export interface VitalValue {
  name: string;
  /** Null shows `missing`. */
  value: string | null;
  missing?: string;
  unit: string;
  kind: SourceKind;
  why: string;
}

const SIMULATED = "Computed by a heart and lung model fitted to this patient's MRI, not measured during exercise.";
const NOTHING = "No exercise simulation has been built for this patient, so there is no number to show.";
const ATTACK = "Computed by a blood flow model of this heart with its front artery shut.";
const NO_PUMPING = "Assumed: a heart in this chaotic rhythm pumps no blood.";

/** Within two beats of the resting pulse, and not moving. */
const atRest = (s: Snapshot, person: Person) =>
  s.kmh === 0 && (s.mode === "rest" || s.mode === "exercise") && s.patient !== null && s.patient.bpm - person.restBpm < 2;

export function vitals(s: Snapshot | null, card: Card | null, person: Person, typed: Typed): VitalValue[] {
  const p = s?.patient ?? null;
  const ef = card && Math.round(card.measured.lv_ef_pct);
  const mri: Omit<VitalValue, "name"> = {
    value: ef === null ? null : String(ef), unit: "%", kind: "measured",
    why: "The share of its blood the left chamber pumps out with each beat, measured on this patient's MRI at rest.",
  };
  const units = { Pulse: "a minute", Pressure: "mmHg", Breaths: "a minute", Blood: "L/min" };
  if (!s || !p) {
    const why = s ? NOTHING : "No patient is open yet.";
    const empty = Object.entries(units).map(([name, unit]): VitalValue => ({
      name, value: null, missing: NOT_AVAILABLE, unit, kind: "none", why,
    }));
    return [...empty, { name: "Pumped at rest", ...mri }];
  }

  const rest = atRest(s, person);
  const stopped = s.stage === "chaos" || s.stage === "stopped";
  const attack = !stopped && (s.mode === "attack" || s.mode === "worst");
  const say = (name: string, value: string, unit: string, [kind, why]: [SourceKind, string]): VitalValue => ({ name, value, unit, kind, why });
  const pick = (inAttack: [SourceKind, string], inChaos: [SourceKind, string], atRestNow: [SourceKind, string] | null): [SourceKind, string] =>
    stopped ? inChaos : attack ? inAttack : (rest && atRestNow) || ["simulated", SIMULATED];

  return [
    say("Pulse", p.bpm.toFixed(0), units.Pulse, pick(
      ["assumed", "In the heart attack the pulse goes to a fixed 100, an input to the blood flow model."],
      ["assumed", NO_PUMPING],
      typed.restBpm
        ? ["simulated", "At rest the simulation starts from the resting pulse typed on this page."]
        : ["assumed", `Nobody has typed a resting pulse, so the page starts from ${person.restBpm}.`])),
    // Without a beat there is one pressure, not an upper and a lower one.
    say("Pressure", stopped ? p.upper.toFixed(0) : `${p.upper.toFixed(0)}/${p.lower.toFixed(0)}`, units.Pressure, pick(
      ["simulated", ATTACK],
      ["assumed", "Once the heart stops pumping, pressure is assumed to fall within seconds."],
      ["assumed", "The scan came without a blood pressure, so the simulation is set to about 120/80 at rest."])),
    say("Breaths", p.breathsMin.toFixed(0), units.Breaths, pick(
      ["assumed", s.mode === "worst"
        ? "No simulation gives breathing here, so it is assumed to follow the body as it slows to a stop."
        : "No simulation gives breathing in a heart attack, so it is assumed to go back to its resting rate."],
      ["assumed", "Breathing is assumed to slow to a few gasps and then stop."], null)),
    say("Blood", p.litresMin.toFixed(1), units.Blood, pick(
      ["simulated", `${ATTACK} It is the pulse times the volume of each beat.`],
      ["assumed", NO_PUMPING],
      ["simulated", "The resting pulse times the volume this heart pumps with each beat in the simulation."])),
    // At rest the scan's own number is better than the model fitted to it.
    rest ? { name: "Pumped", ...mri } : say("Pumped", p.efPct.toFixed(0), "%", pick(["simulated", ATTACK], ["assumed", NO_PUMPING], null)),
  ];
}

/** The numbers beside the heart: what this heart does with each beat, now. */
export function heartNumbers(s: Snapshot, card: Card): VitalValue[] {
  const r = s.patient ?? s.resting;
  const m = card.measured;
  const scan = s.mode === "rest";
  const from = (why: string): Pick<VitalValue, "kind" | "why"> => scan ? { kind: "measured", why } : { kind: "simulated", why: s.mode === "attack" || s.mode === "worst" ? ATTACK : SIMULATED };
  const perBeat = scan ? m.lv_sv_ml : r && r.bpm > 0 ? (r.litresMin * 1000) / r.bpm : 0;
  const value = (x: string) => (r ? x : null);
  const all: VitalValue[] = [
    { name: "Pumped out each beat", value: value(String(Math.round(scan ? m.lv_ef_pct : (r?.efPct ?? 0)))), unit: "% of its blood",
      ...from("The share of its blood the left chamber pumps out with each beat, measured on this patient's MRI at rest.") },
    { name: "Blood each beat", value: value(String(Math.round(perBeat))), unit: "mL",
      ...from("What the left chamber holds when full, less what is left after the squeeze, measured on this patient's MRI.") },
    { name: "Pulse", value: value((r?.bpm ?? 0).toFixed(0)), unit: "a minute", ...(s.patient && s.mode === "exercise"
      ? { kind: "simulated" as const, why: SIMULATED }
      : { kind: "assumed" as const, why: s.mode === "attack" ? "In the heart attack the pulse goes to a fixed 100, an input to the blood flow model."
        : "The scan came without a pulse, so the heart is shown at an assumed resting pulse." }) },
    { name: "Blood each minute", value: value((r?.litresMin ?? 0).toFixed(1)), unit: "L", kind: "simulated",
      why: "The pulse times the blood of each beat. The pulse is assumed, so this is not a measurement." },
  ];
  return all.map((v) => (v.value === null ? { ...v, missing: NOT_AVAILABLE } : v));
}

/** One short sentence for the state the heart is in, and one line of detail when there is something to add. */
export function sentence(s: Snapshot, panel: Panel, person: Person): { text: string; detail?: string } {
  if (s.stage === "starved") return { text: "The front artery is shut. Part of the heart wall gets no blood." };
  if (s.stage === "chaos") return { text: "The rhythm is chaos. The heart pumps no blood." };
  if (s.stage === "stopped") return { text: "Breathing has stopped." };
  if (!s.patient) {
    const body = s.healthy ? "The body shows a healthy person at the chosen speed. " : "";
    return { text: NO_SIMULATION, detail: `${body}The heart shows this patient at rest.` };
  }
  if (s.limit === "range") return { text: `${ABOVE_RANGE}.`, detail: "The numbers stay at the hardest effort that was simulated." };
  if (s.mode === "rest") return { text: atRest(s, person) ? "This heart is at rest." : "This heart is slowing down again." };
  if (s.kmh === 0) return { text: "Standing still. Set a speed." };
  if (s.limit === "peak") return { text: "This heart has reached its estimated peak pulse.", detail: "An estimate from other people, not a limit measured in this heart." };
  if (s.patient.bpm >= panel.peak.low)
    return { text: "This heart is close to its limit.", detail: "Its pulse is inside the range estimated for its peak." };
  return { text: "This heart is working harder than at rest." };
}
