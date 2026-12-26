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
    text: "The live pump is said to have failed after 10 s with a mean pressure below 30 mmHg. Whether the rhythm breaks into chaos is not calculated: that part is chance, and no equation gives it for one person.",
  },
  {
    id: "live-breathing",
    text: "Breathing answers only to the oxygen in the blood; the acid that also drives it in a real heart attack is left out. A resting rate of 16 breaths a minute, 0.25 litres of air reaching the lungs in each breath and a ceiling of 45 breaths a minute are assumed, and breathing fades over 3 minutes once the brain is starved.",
  },
  {
    id: "live-ecg",
    text: "The live ECG is not this patient's: the time of each beat is calculated, while the shape of the beat and what each shut artery does to it are median beats from 26 people whose artery was blocked by a balloon (STAFF III, PhysioNet). The lead shown is the one in which that artery moved the line most.",
  },
  {
    id: "live-bulge",
    text: "The wall without blood carries no force of its own and gives way to the pressure inside the chamber within about 0.05 s; its stiffness is taken to be that of the living wall, which a scarred wall would not keep.",
  },
  {
    id: "live-dying",
    text: "How much muscle dies comes from dogs whose artery was tied off (Reimer 1977): nothing in the first 20 minutes, 38% at 40 minutes, 57% at 3 hours, 71% at 6 hours, 85% at a day, taken along a straight line against the logarithm of the time between those points. A person's own arteries and any second supply would change this.",
  },
  {
    id: "live-brain",
    text: "The brain holds its own blood flow until the mean pressure falls below 60 mmHg and then loses it in proportion; consciousness is taken to go when the oxygen pressure in the brain falls below 20 mmHg, which in this model happens 4 to 10 s after the blood stops, as the books describe.",
  },
  {
    id: "live-stop",
    text: "The heart is taken to stop beating once the oxygen pressure in its own muscle has been below 10 mmHg for 20 s. The threshold is assumed; what follows from it, death within minutes of losing all blood supply, matches what is seen.",
  },
  {
    id: "live-lungs",
    text: "Water seeps into the lungs above 18 mmHg in the lung veins, a published threshold; how fast it then spoils the loading of oxygen, up to 45% of the blood passing unloaded at 40 mmHg, is assumed.",
  },
  {
    id: "live-fast",
    text: "The pulse cannot be driven past 220 less the person's age, with 60 years assumed when the age is not known.",
  },
  {
    id: "live-jump",
    text: "Letting an hour pass moves the clock and the dying on at once and then runs the equations properly for 30 s; it is used only while the heart is settled, and it lands where running every step lands.",
  },
  {
    id: "live-pain",
    text:
      "The pain of an attack pulls the nerves out of balance: of 74 people seen within half an hour of the onset, 68 " +
      "had signs of it, too much vagus in 41 and too much adrenaline in 27 [Webb, Adgey and Pantridge, BMJ 1972]. Which " +
      "one tends to follow the artery, the front wall bringing the adrenaline answer and the lower wall the vagal one. " +
      "How hard each pulls is fitted to what is seen at the bedside, about 20 beats a minute and 20 mmHg either way, " +
      "and not taken from a paper. It is assumed to come up over 20 seconds, hold for 10 minutes and fade over 15.",
  },
  {
    id: "live-rhythm",
    text:
      "Whether the rhythm breaks into chaos is not predicted here, because for one person it is chance. The page offers " +
      "it as a possibility and shows the published chance so far: 3.7% of 9,720 people met it within two days, 3.1% " +
      "within the first four hours [GISSI-2], and of the episodes that happen an earlier series of 301 people found 30% " +
      "in the first hour and 47% in the first two. Those are people who reached a hospital alive, so the true early " +
      "risk is higher. While the rhythm is broken the muscle quivers and pumps nothing. The chaotic line is drawn from " +
      "measured numbers: the rate of the quiver, its size and how fast it fades were taken over 39 four-second windows " +
      "of every fibrillation episode in six recordings of people in it (vfdb, PhysioNet), about 3.5 quivers a second " +
      "and 2.2 mV from trough to peak, fading with a time constant near 96 s. The wandering of the rate inside its " +
      "measured spread, and the two harmonics that make the quiver coarse, are drawn by us.",
  },
];
