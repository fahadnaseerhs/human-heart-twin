// What drives the body. Nothing here has a clock: time, breath and beat all come from the session snapshot.
//
// HOW EACH MOVEMENT IS DRIVEN (the page shows these)
//
// 1. Steps a minute, from the speed.
//    Walking: mean measured steps a minute of 76 adults on a treadmill, straight lines between the measured speeds
//    (Tudor-Locke et al. 2019, CADENCE-Adults, Int J Behav Nutr Phys Act 16:8, Table 2; 0.8 to 8 km/h).
//    Running: strides a second = 1.509 + 0.094 (v - 3.89) + 0.006 (v - 3.89)^2, v in m/s, for the average of 54
//    runners on a treadmill at 10 to 18 km/h (Patoz et al. 2021, Front Physiol 11:625557, Table 3). Their middle
//    speed was 3.89 m/s. Running at 8 to 10 km/h carries that curve a little below the speeds they measured.
//    Walking turns into running over 7.67 ± 0.45 km/h (Hansen et al. 2017, Sci Rep 7:2010).
//    The same runners give how long each foot stays down: 33.15 - 3.77 (v - 3.89) + 1.05 (v - 3.89)^2 % of a stride.
//    When jogging turns into sprinting only chooses the look of the movement; it changes no number.
// 2. Stride length = speed / strides a minute. So step length x steps is always the speed.
// 3. The ground moves back at exactly the body's speed; its lines are 1 m apart. While a foot is down it moves with
//    the ground (walker.ts). A new speed is reached at 2 m/s each second, like a treadmill belt, by feet and ground alike.
// 4. Chest: 0 to 1 full from breathPhase, times the air in each breath (airLMin / breathsMin). When that is not known,
//    or breathing stops, the chest sinks back to its resting depth at 1.5 L a second and stays there. The skin moves out by that volume divided by the area of the moving chest and belly, so the
//    volume shown is the volume breathed. It is drawn CHEST_DRAWN times deeper than that, to be visible at this size.
//    Breathing in takes the first 40% of each breath.
// 5. Heart light, at the heart's place in the chest: grows from beatPhase 0 to 0.35 (squeezing), then fades (filling).
//    No pulse, no light.
// 6. Warmth = (effort - 0.4) / 0.6, held between 0 and 1. Effort is the pulse as a share of the estimated peak pulse:
//    blue-white up to 40% of peak, warmest at the peak. No value, no warmth.
// 7. Worst case: the session brings the speed down and the body follows it. From "chaos" on it dims to 30% over 4 s,
//    a drawing choice. Breathing and heart light still come only from the snapshot.
// 8. No simulation for this patient: the body stands still, with no breath, beat or warmth.
import type { Reading, Snapshot } from "../sim/types";

/** What a viewer should know about how the body is drawn: plain sentences, ready for the page. */
export const DRAWING_NOTES: readonly string[] = [
  "Chest movement is drawn twice as deep as the air breathed.",
  "The chest stays still when the air in a breath is not known.",
  "Lines on the ground are 1 metre apart.",
  "Steps match the speed, using the average of people measured on treadmills: 76 walking and 54 running.",
  "The same body is drawn for every patient; it does not show their own build or sex.",
  "The heart light marks where a heart usually sits, not where this patient's heart was scanned.",
  "The body's colour warms from 40% of the estimated peak pulse to 100%.",
  "In the worst case the body dims over 4 seconds once the rhythm turns chaotic; the dimming is a drawing choice.",
];

export const CHEST_DRAWN = 2;
const KMH_PER_MPH = 1.609344;
const BELT_KMH_PER_S = 2 * 3.6;
const DIMMED = 0.3;
const DIM_S = 4;
/** How fast a chest left without a known breath sinks back to rest. */
const SINK_L_PER_S = 1.5;

/** [km/h, steps a minute]: Tudor-Locke 2019, 0.5 to 5 mph. */
const WALKED = [0, 45.4, 67.8, 83.8, 96.1, 105.8, 113.6, 121.5, 129.0, 139.9, 146.4].map(
  (steps, i) => [i * 0.5 * KMH_PER_MPH, steps] as const,
);
const SLOWEST_WALK = WALKED[1]![0];

export interface Gait {
  idle: number;
  walk: number;
  jog: number;
  sprint: number;
  stepsPerMin: number;
}

const between = (x: number, from: number, to: number) => Math.min(1, Math.max(0, (x - from) / (to - from)));

function walkingSteps(kmh: number) {
  const i = Math.min(WALKED.length - 1, Math.max(1, WALKED.findIndex(([v]) => v >= kmh)));
  const [v0, s0] = WALKED[i - 1]!;
  const [v1, s1] = WALKED[i]!;
  return s0 + (s1 - s0) * between(kmh, v0, v1);
}

function runningSteps(kmh: number) {
  const over = kmh / 3.6 - 3.89;
  return 120 * (1.509 + 0.094 * over + 0.006 * over * over);
}

/** How much of each movement is shown at a speed (adding to 1), and the steps a minute. */
export function gait(speed: number): Gait {
  const kmh = speed > 0 ? speed : 0;
  const moving = between(kmh, 0, SLOWEST_WALK);
  const running = between(kmh, 7.67 - 0.45, 7.67 + 0.45);
  const sprinting = running * between(kmh, 11, 18);
  return {
    idle: 1 - moving,
    walk: moving * (1 - running),
    jog: running - sprinting,
    sprint: sprinting,
    // Both parts run beside each other only while walking turns into running.
    stepsPerMin: (running < 1 ? walkingSteps(kmh) * (1 - running) : 0) + (running > 0 ? runningSteps(kmh) * running : 0),
  };
}

/** Metres covered by one stride (two steps). */
export function strideM(kmh: number) {
  const { stepsPerMin } = gait(kmh);
  return stepsPerMin > 0 ? ((kmh / 3.6) * 120) / stepsPerMin : 0;
}

/** Share of a running stride for which each foot is on the ground. */
export function runningContact(kmh: number) {
  const over = kmh / 3.6 - 3.89;
  return Math.min(0.45, Math.max(0.25, (33.15 - 3.77 * over + 1.05 * over * over) / 100));
}

/** Litres of air in each breath; 0 when there is no breath or nothing tells how much air it moves. */
export function breathLitres(reading: Reading | null) {
  if (!reading || !(reading.breathsMin > 0) || reading.airLMin === null) return 0;
  return Math.max(0, reading.airLMin / reading.breathsMin);
}

/** How full the breath is, 0 to 1. */
export function chestFill(breathPhase: number) {
  const p = breathPhase < 0.4 ? breathPhase / 0.4 : 1 - (breathPhase - 0.4) / 0.6;
  return (1 - Math.cos(Math.PI * Math.min(1, Math.max(0, p)))) / 2;
}

/** The heart light, 0 to 1. */
export function heartGlow(beatPhase: number) {
  const p = beatPhase < 0.35 ? beatPhase / 0.35 : 1 - (beatPhase - 0.35) / 0.65;
  return Math.sin((Math.PI / 2) * Math.min(1, Math.max(0, p))) ** 2;
}

export function warmth(effort: number | null) {
  return effort !== null && effort > 0 ? between(effort, 0.4, 1) : 0;
}

/** Where the body is in its movement. */
export interface Motion {
  t: number;
  light: number;
  /** The speed of feet and ground: the session's, reached smoothly. */
  kmh: number;
  /** Strides taken; the part after the whole number is the place in the stride. */
  strides: number;
  groundM: number;
  /** Litres of air in the chest above its resting depth. */
  chestL: number;
}

const wantedKmh = (s: Snapshot) => (s.patient && s.kmh > 0 ? s.kmh : 0);
const wantedLight = (s: Snapshot) => (s.stage === "chaos" || s.stage === "stopped" ? DIMMED : 1);
const towards = (from: number, to: number, step: number) => (to > from ? Math.min(to, from + step) : Math.max(to, from - step));

export function startMotion(s: Snapshot): Motion {
  const chestL = chestFill(s.breathPhase) * breathLitres(s.patient);
  return { t: s.t, light: wantedLight(s), kmh: wantedKmh(s), strides: 0, groundM: 0, chestL };
}

/** Moves on by the time that passed in the session. */
export function nextMotion(m: Motion, s: Snapshot): Motion {
  const dt = s.t - m.t;
  if (dt < 0) return startMotion(s);
  if (dt === 0) return m;
  const kmh = s.patient ? towards(m.kmh, wantedKmh(s), BELT_KMH_PER_S * dt) : 0;
  const litres = breathLitres(s.patient);
  return {
    t: s.t, kmh,
    light: towards(m.light, wantedLight(s), ((1 - DIMMED) * dt) / DIM_S),
    strides: m.strides + (gait(kmh).stepsPerMin / 120) * dt,
    groundM: m.groundM + (kmh / 3.6) * dt,
    chestL: !s.patient ? 0 : litres > 0 ? chestFill(s.breathPhase) * litres : towards(m.chestL, 0, SINK_L_PER_S * dt),
  };
}
