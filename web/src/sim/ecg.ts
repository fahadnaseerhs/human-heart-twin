// An ECG line for the live heart. When each beat comes is calculated by the live heart; the shape of a beat is a published
// average [McSharry 2003, ECGSYN], because these patients' ECGs were never recorded with their scans.
//   dz/dt = w (sum over P, Q, R, S, T of -a d exp(-d d / (2 b b))) - (z - z0),   d = angle in the beat - the wave's angle
const WAVES = [[-70, 1.2, 0.25], [-15, -5, 0.1], [0, 30, 0.1], [15, -7.5, 0.1], [100, 0.75, 0.4]] as const; // degrees, a, b
const RAD = Math.PI / 180, MV = 3.7; // scales the tall wave to about 1.1 mV
/**
 * Assumed: how far the line between the S and the T wave lifts when a part of the wall has no blood at all. 0.2 mV is the
 * height from which doctors call it a sign of a shut artery.
 */
export const ST_LIFT_MV = 0.2;
const ST_AT = 50 * RAD, ST_WIDTH = 0.35;

export class EcgLine {
  mv = 0;
  /** `inBeat` 0 to 1 from the start of squeezing; `starved` 0 to 1, the most starved part of the wall. */
  step(dt: number, inBeat: number, period: number, starved: number) {
    const angle = 2 * Math.PI * (inBeat > 0.5 ? inBeat - 1 : inBeat);
    const wave = (at: number, a: number, b: number) => {
      let d = angle - at;
      if (d > Math.PI) d -= 2 * Math.PI;
      if (d < -Math.PI) d += 2 * Math.PI;
      return -a * d * Math.exp((-d * d) / (2 * b * b));
    };
    let slope = 0;
    for (const [at, a, b] of WAVES) slope += MV * wave(at * RAD, a, b);
    slope += wave(ST_AT, (ST_LIFT_MV * starved) / ST_WIDTH ** 2, ST_WIDTH);
    this.mv += dt * ((slope * 2 * Math.PI) / period - this.mv);
  }
}
