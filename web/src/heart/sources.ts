// Where each drawn part comes from, in words the page can show. The one list to keep true when the drawing changes.
import type { HeartInfo } from "../data/types";
import { isAttack } from "./life";

/**
 * "patient": this patient's MRI. "learned": our AI's answer. "reference": other people's scans or typical anatomy.
 * "simulated": calculated. "drawn": assumed or guessed, or our choice.
 */
export type Origin = "patient" | "learned" | "reference" | "simulated" | "drawn";
export interface PartSource {
  part: string;
  origin: Origin;
  text: string;
}

/** `hasRhythm`: a computed rhythm for this heart is loaded. Without one, none is drawn and none is claimed. */
export function heartSources(info: HeartInfo, hasRhythm: boolean): PartSource[] {
  const wall = info.checks.wall as { mean_abs_mm?: number } | undefined;
  const fit = wall?.mean_abs_mm === undefined ? "" : ` Wall thickness is within ${wall.mean_abs_mm.toFixed(1)} mm of the measured value on average.`;
  const attack = isAttack(info);
  // The same cases as `finding` in tags.ts: a healthy answer points at nothing, nor does a thick wall after the attack.
  const pointed = ["DCM", "MINF", "ARV", ...(attack ? [] : ["HCM"])].includes(info.card.top ?? "");
  return [
    { part: "Lower chambers and left wall", origin: "patient", text: `This patient's MRI, outlined by our AI. A healthy person's heart was reshaped to match it.${fit}` },
    { part: "Tip and top of the lower chambers", origin: "drawn", text: "Partly guessed. The MRI slices are 5 to 10 mm apart." },
    { part: "Coloured wall areas", origin: "patient", text: attack ? "Purple walls thickened too little on this patient's MRI, before the attack." : "Purple walls thicken too little, yellow walls are too thick. Both are measured on this patient's MRI." },
    attack
      ? { part: "Squeezing", origin: "simulated", text: "Calculated: the wall fed by the blocked artery almost stops moving. This patient's scan does not show this." }
      : { part: "Squeezing", origin: "patient", text: "The full and the squeezed shape are measured, and so is the left volume between them, which times both sides. When this patient's exercise is simulated, the simulation says how far the heart moves between those two shapes." },
    { part: "Pulse", origin: "simulated", text: "The heart beats at the pulse shown on the page. Without an exercise simulation that is the resting pulse beside 'This person', and a fixed 100 in a heart attack. A faster beat mostly shortens the rest between squeezes, as is typical." },
    { part: "Upper chambers' squeeze", origin: "drawn", text: "Typical timing and size. Not measured." },
    ...(pointed ? [{ part: "Label for the AI's answer", origin: "learned" as const, text: "Our AI chose what to point at. Any number in it is measured on this patient's MRI." }] : []),
    { part: "Right wall, upper chambers, valves and big pipes", origin: "reference", text: "Borrowed from a healthy person's CT scan and stretched to fit." },
    { part: "Arteries on the heart", origin: "reference", text: "Borrowed from another person's scan. This MRI does not show arteries." },
    ...(attack ? [{ part: "Blocked artery and dark wall", origin: "simulated" as const, text: "A what-if. The dark area is the wall this artery usually feeds. It darkens as the calculated pumping falls." }] : []),
    { part: "Blood in the chambers", origin: "simulated", text: "Calculated from how the walls move. Each dot is a fixed share of the blood. A few dots are moved now and then to keep the amounts right. Swirls are missing, and blue only marks blood on its way to the lungs." },
    { part: "Blood in the heart's arteries", origin: "drawn", text: "Typical speed, in step with the beat. Not measured." },
    { part: "Ends of the big pipes", origin: "drawn", text: "Drawn longer by us. The scan stops just above the heart." },
    { part: "Electric signal and wires", origin: "reference", text: "Typical paths and timing. This patient has no ECG here." },
    { part: "Heart after it stops", origin: "drawn", text: "Drawn relaxed at its full scan size. Its true size then is not calculated." },
    ...(hasRhythm ? [{ part: "Chaotic rhythm", origin: "simulated" as const, text: "Simulated on this heart's shape after we triggered it. The file is short, so its last part is replayed again and again. It is not this patient's risk." }] : []),
    { part: "Colours", origin: "drawn", text: "Chosen by us to tell the parts apart. An MRI has no colour." },
  ];
}
