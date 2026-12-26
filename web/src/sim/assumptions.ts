// Every value of the session model that nobody measured, learned or simulated. The doctor's panel shows this list.
import { RUN_FROM_KMH, WALK_UP_TO_KMH } from "./energy";
import type { Person } from "./types";

export const DEFAULT_PERSON: Person = { age: 55, restBpm: 67, sex: null };
/** How quickly the patient's values follow effort. */
export const RISE_S = 45;
export const FALL_S = 60;
/** The patient's pulse never leaves these limits while the heart beats, and never changes faster than this. */
export const PULSE_LIMITS = [30, 220] as const;
export const PULSE_CHANGE_PER_S = 4.9;
/** How quickly pulse, volume per beat, pressure and share pumped reach the heart file's attack values. */
export const ATTACK_S = 4;
/** Worst case: time without blood before the rhythm breaks, then how pressure and breathing end. */
export const STARVED_S = 12;
export const PRESSURE_FALL_S = 2.6;
export const PRESSURE_LEFT_MMHG = 12;
export const GASPS_MIN = 6;
export const GASP_EASE_S = 5;
export const BREATHING_STOPS_S = 40;
/** The live heart: the middle of the usual 12 to 20 breaths a minute of an adult at rest. */
export const RESTING_BREATHS_MIN = 16;

export interface Assumption {
  id: string;
  /** One plain sentence, ready for the page. */
  text: string;
}

export const ASSUMPTIONS: readonly Assumption[] = [
  {
    id: "person",
    text: `Until someone types them, age is ${DEFAULT_PERSON.age}, resting pulse is ${DEFAULT_PERSON.restBpm} and sex is not given.`,
  },
  { id: "sex", text: "When sex is not given, the healthy line is the average of the line for a woman and the line for a man." },
  { id: "body", text: "The healthy line is for a person of the patient's own height and weight." },
  {
    id: "resting-heart",
    text:
      "Without an exercise simulation the heart is shown at rest: the pumped volume is measured on the MRI, the pulse is the resting " +
      "pulse on this page, and the pressure is set to 120/80. In a heart attack it moves to the computed attack values.",
  },
  {
    id: "speed-blend",
    text: `Oxygen need changes smoothly from the walking formula at ${WALK_UP_TO_KMH} km/h to the running formula at ${RUN_FROM_KMH} km/h.`,
  },
  {
    id: "patient-timing",
    text:
      `The patient's pulse, blood values and breathing take about ${RISE_S} s to rise and ${FALL_S} s to recover; these times are ` +
      "typical values, because the treadmill tests raise the speed too gradually to show how quickly a body responds.",
  },
  {
    id: "typed-pulse",
    text:
      "The pulse starts from the typed resting pulse and its rise is stretched or squeezed to end at the simulated top, " +
      "or stays flat if the typed pulse is already higher; this never makes the pulse fall as speed rises, " +
      "but a dip in the simulation itself still shows.",
  },
  {
    id: "typed-pulse-flow",
    text:
      "A typed resting pulse leaves the volume pumped per beat unchanged, because the MRI measured that volume, " +
      "so blood flow changes with the pulse.",
  },
  { id: "resting-pressure", text: "Resting blood pressure is taken to be 120/80 mmHg; it was not measured in this patient." },
  { id: "no-anaemia", text: "The peak pulse estimate assumes no anaemia, because no blood test is available." },
  {
    id: "pulse-limits",
    text:
      `While the heart beats, the patient's pulse stays between ${PULSE_LIMITS[0]} and ${PULSE_LIMITS[1]} beats a minute ` +
      `and changes by at most ${PULSE_CHANGE_PER_S} beats a minute each second.`,
  },
  { id: "above-range", text: "Above the hardest simulated effort, the last simulated values are held and nothing is guessed beyond them." },
  {
    id: "attack-pulse",
    text: "The pulse during the heart attack was a fixed input to the circulation model, not something the model worked out.",
  },
  { id: "attack-onset", text: `When the heart attack begins, the blood values move to their computed attack values in about ${ATTACK_S} s.` },
  {
    id: "attack-breathing",
    text: "During a heart attack the person stops moving and both breathing rate and air breathed per minute go back to rest, because no simulation gives them.",
  },
  {
    id: "healthy-goes-on",
    text: "In the heart attack and the worst case, the healthy person keeps going at the last speed before it began.",
  },
  { id: "starved", text: `In the worst case the heart muscle goes ${STARVED_S} s without blood before the rhythm turns to chaos.` },
  {
    id: "slowing",
    text: `In the worst case the patient slows evenly to a stop over those ${STARVED_S} s, and breathing follows the falling speed with its usual delay.`,
  },
  { id: "no-pumping", text: "From the moment the rhythm is chaotic, the heart pumps no blood, so pulse, blood flow and share pumped out are zero." },
  {
    id: "pressure-fall",
    text: `Once the heart stops pumping, blood pressure falls towards ${PRESSURE_LEFT_MMHG} mmHg, with most of the fall in the first ${PRESSURE_FALL_S * 2} s.`,
  },
  {
    id: "gasps",
    text: `In the chaos, breathing slows over about ${GASP_EASE_S} s to ${GASPS_MIN} gasps a minute and stops ${BREATHING_STOPS_S} s after the chaos begins.`,
  },
  {
    id: "live-start",
    text: "The live heart attack starts from this heart's MRI volumes with a pulse of 67, a pressure of 120/80, 5 mmHg in the body's veins and 10 mmHg in the lung veins; only the volumes were measured.",
  },
  {
    id: "live-wall",
    text: "In the live heart attack a wall without blood loses 95% of its squeeze, and most of that within about 20 s; each artery is taken to feed the same standard wall areas in every heart.",
  },
  {
    id: "live-nerves",
    text: "The live heart answers with the nerves of an average healthy person; a patient with a weak heart may answer less.",
  },
  {
    id: "live-supply",
    text: "Muscle with open arteries keeps its strength until the mean pressure that feeds it drops below 60 mmHg, and then weakens in proportion.",
  },
  {
    id: "live-right",
    text: "Shutting the right artery weakens only the left chamber here; its effect on the right chamber and on the heart's own pacemaker is left out.",
  },
  {
    id: "live-failed",
    text: "The live pump is said to have failed after 10 s with a mean pressure below 30 mmHg. When the rhythm would break or the person would die is not calculated.",
  },
  {
    id: "live-breathing",
    text: "In the live heart attack breathing stays at 16 breaths a minute, a usual resting rate, because no equation here gives it; after the pump has failed it turns to gasps and stops as in the worst case.",
  },
  {
    id: "live-ecg",
    text: "The live ECG is not this patient's: only the time of each beat is calculated, the shape of a beat is a published average, and a wall without blood lifts the line after the tall wave by up to 0.2 mV.",
  },
];
