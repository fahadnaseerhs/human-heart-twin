// Oxygen in the blood, the brain and the body, and the breathing it drives. Equations and constants as in the OpenCRS
// engine this project already uses (Ursino and Magosso's cardiorespiratory model; MIT licence), with carbon dioxide held
// at its resting value, because the live heart has no equation for it.
//
// Oxygen in blood, from its pressure [Ursino 1997 dissociation curve]:
//   S = P^2.6 / (P^2.6 + 26.6^2.6)          C = 0.00134 x 150 x S + 3.03e-5 P      mL of oxygen in each mL of blood
// Lungs, 2.5 L of air meeting the blood:
//   dPA/dt = (VA (150 - PA) - 713 Q (Ca - Cv)) / 2.5
// Body and brain, each a tank of blood that uses oxygen:
//   V dCv/dt = Q (Ca - Cv) - use
// Breathing answers to a low oxygen pressure [the model's hypoxic drive]:
//   VA = 0.067 (1 + 4.72e-9 (104 - PA)^4.9)   L a second
// Carbon dioxide is left out, so breathing here answers only to a shortage of oxygen. In a real heart attack acid in the
// blood also drives it, and that part is missing.
//
// Blood that passes the lungs without meeting air rises when the pressure in the lung veins pushes water into them; the
// pressure at which that begins is published, how fast it then grows is assumed.

/** Air drawn in, mmHg of oxygen: 21.04% of dry air at 760 mmHg less the water in the airways. */
const IN_MMHG = 0.210379 * (760 - 47);
const LUNG_L = 2.5, DRY = 760 - 47;
const REST_VA_LS = 0.067, HYPOXIC = 4.72e-9, HYPOXIC_POWER = 4.9, FULL_MMHG = 104;
const SHUNT = 0.04; // blood that misses the air altogether
const BLOOD_S = 2; // seconds for blood to travel from the lungs to the body
/** The blood each tank holds, litres: the body's oxygen store [OpenCRS], and the brain's own blood (about 5 mL in each 100 g). */
const BODY_L = 0.25, BRAIN_L = 0.075;
/** Water starts to seep into the lungs above this pressure in the lung veins; it is read at the bedside the same way. */
export const WET_LUNGS_MMHG = 18;
/** Assumed: how much blood misses the air once the lungs are wet, and the pressure by which that is at its worst. */
const WET_SHUNT = 0.45, WET_FULL_MMHG = 40;
/** Below this oxygen pressure in the brain a person loses consciousness: assumed, and checked against the 4 to 10 s it takes when the blood stops. */
export const AWAKE_MMHG = 20;
/** Oxygen used each second, litres: whole body, brain [OpenCRS] and heart muscle (about 27 mL a minute at rest). */
const ALL_USE = 0.25 / 60, BRAIN_USE = 0.925 / 1000, HEART_USE = 0.027 / 60;
/** What is left for the rest of the body once the brain and the heart have taken theirs. */
const BODY_USE = ALL_USE - BRAIN_USE - HEART_USE;
/** Share of the blood the brain takes at rest, and the pressure below which its flow falls with the pressure. */
export const BRAIN_SHARE = 0.15, BRAIN_FLOOR_MMHG = 60;
/** Share of the blood the heart muscle itself takes at rest (about 250 mL a minute), and the blood it holds. */
const HEART_SHARE = 0.05, HEART_L = 0.012;
/** Below this oxygen pressure the heart muscle cannot keep beating: assumed. */
export const HEART_STOP_MMHG = 10;
/** Assumed: breaths a minute at rest, the air each breath brings to the lungs, and the most breaths a minute. */
export const REST_BREATHS = 16, PER_BREATH_L = 0.25, MOST_BREATHS = 45;
/** Breathing is driven from the brain, so it fades with it and stops a few minutes after the blood does: assumed. */
const GASP_S = 180;

/** mL of oxygen in each mL of blood, from its pressure in mmHg. */
export function oxygenIn(mmhg: number) {
  const p = Math.max(mmhg, 0), s = p ** 2.6 / (p ** 2.6 + 26.6 ** 2.6);
  return 0.00134 * 150 * s + 3.03e-5 * p;
}
/** The other way round. */
export function pressureOf(content: number) {
  let lo = 0, hi = 700;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (oxygenIn(mid) < content) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export interface Breath {
  /** Oxygen pressure in the lungs and in the arteries, mmHg. */
  lungMmhg: number;
  bloodMmhg: number;
  /** How full of oxygen the blood leaving the lungs is, 0 to 100. */
  saturation: number;
  breathsMin: number;
  /** Litres of blood the brain gets each minute, the oxygen pressure in it, and whether the person is still awake. */
  brainLMin: number;
  brainMmhg: number;
  awake: boolean;
  /** Oxygen pressure in the heart muscle itself. Normally about 25 mmHg: it takes most of the oxygen it is given. */
  heartMmhg: number;
}

export class Oxygen {
  /** Oxygen pressure in the lungs, and content in the arteries, the body and the brain. */
  lung = 100;
  private artery = oxygenIn(100 * (1 - SHUNT) + 40 * SHUNT);
  private body = oxygenIn(40);
  private brain = oxygenIn(38);
  private heart = oxygenIn(26);
  private gasping = 0;
  private delayed = this.artery;
  breath: Breath = { lungMmhg: 100, bloodMmhg: 95, saturation: 97, breathsMin: REST_BREATHS, brainLMin: 0.75, brainMmhg: 31, awake: true, heartMmhg: 26 };

  /** `litresMin` is what the heart pumps, `meanMmhg` the mean blood pressure, `lungVein` the pressure in the lung veins. */
  step(dt: number, litresMin: number, meanMmhg: number, lungVein = 10) {
    const q = Math.max(0, litresMin) / 60; // litres a second through the lungs
    // The brain holds its own flow until the pressure falls below the range it can hold.
    const brainQ = BRAIN_SHARE * (5 / 60) * Math.min(1, Math.max(0, meanMmhg / BRAIN_FLOOR_MMHG));
    // The heart's own arteries fill between beats, so what they carry follows the pressure in the same way.
    const heartQ = HEART_SHARE * (5 / 60) * Math.min(1, Math.max(0, meanMmhg / BRAIN_FLOOR_MMHG));
    const bodyQ = Math.max(0, q - brainQ - heartQ);

    const wet = Math.min(1, Math.max(0, (lungVein - WET_LUNGS_MMHG) / (WET_FULL_MMHG - WET_LUNGS_MMHG)));
    const past = SHUNT + WET_SHUNT * wet;
    const mixed = (1 - past) * oxygenIn(this.lung) + past * this.body;
    this.artery = mixed;
    this.delayed += (dt * (mixed - this.delayed)) / BLOOD_S; // the time blood takes to arrive
    const arrives = this.delayed;

    // The sensors that speed up breathing sit in the arteries, so they read the blood that has left the lungs.
    const inBlood = pressureOf(arrives), brain = pressureOf(this.brain), heart = pressureOf(this.heart);
    // Breathing is ordered by the brain. Once the brain is starved it fades to the last few gasps, then stops.
    this.gasping = brain >= AWAKE_MMHG ? 0 : this.gasping + dt;
    const left = Math.max(0, 1 - this.gasping / GASP_S);
    const va = left * REST_VA_LS * (1 + HYPOXIC * Math.max(0, FULL_MMHG - inBlood) ** HYPOXIC_POWER);
    this.lung += (dt * (va * (IN_MMHG - this.lung) - DRY * q * (mixed - this.mixedVein(bodyQ, brainQ, heartQ)))) / LUNG_L;
    this.lung = Math.min(IN_MMHG, Math.max(0, this.lung));
    this.body += (dt * (bodyQ * (arrives - this.body) - BODY_USE)) / BODY_L;
    this.brain += (dt * (brainQ * (arrives - this.brain) - BRAIN_USE)) / BRAIN_L;
    this.heart += (dt * (heartQ * (arrives - this.heart) - HEART_USE)) / HEART_L;
    this.heart = Math.max(0, this.heart);
    this.body = Math.max(0, this.body);
    this.brain = Math.max(0, this.brain);

    this.breath = {
      lungMmhg: this.lung, bloodMmhg: inBlood, saturation: (100 * (arrives - 3.03e-5 * inBlood)) / (0.00134 * 150),
      breathsMin: Math.min(MOST_BREATHS, (va * 60) / PER_BREATH_L),
      brainLMin: brainQ * 60, brainMmhg: brain, awake: brain >= AWAKE_MMHG, heartMmhg: heart,
    };
  }
  private mixedVein(bodyQ: number, brainQ: number, heartQ: number) {
    const all = bodyQ + brainQ + heartQ;
    return all > 0 ? (bodyQ * this.body + brainQ * this.brain + heartQ * this.heart) / all : this.body;
  }
}
