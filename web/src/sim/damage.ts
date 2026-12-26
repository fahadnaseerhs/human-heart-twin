// How much of a starved wall dies, and when. Measured in dogs whose coronary artery was tied off for a set time
// [Reimer, Lowe, Rasmussen and Jennings, Circulation 1977;56:786-794, the wavefront of cell death]: of the muscle the
// shut artery fed, 38% was dead after 40 minutes, 57% after 3 hours, 71% after 6 hours and 85% after 24 hours. Nothing
// dies in the first 20 minutes, and the inner layer goes first.
//
// Between those measurements the share is taken along a straight line against the logarithm of the time, which is how
// the paper's own figure is drawn. These are dogs, and a person's own arteries vary, so the timing of a real heart
// attack differs; what the page shows is a heart with this condition, not a prediction for one person.

/** Minutes shut, and the share of that artery's muscle that is dead for good. */
const MEASURED: readonly (readonly [number, number])[] = [
  [20, 0], [40, 0.38], [180, 0.57], [360, 0.71], [1440, 0.85],
];

/** The share of the wall this artery fed that has died, after `seconds` with the artery shut. */
export function deadShare(seconds: number): number {
  const min = seconds / 60;
  if (min <= MEASURED[0]![0]) return 0;
  const last = MEASURED[MEASURED.length - 1]!;
  if (min >= last[0]) return last[1];
  for (let i = 1; i < MEASURED.length; i++) {
    const [t0, d0] = MEASURED[i - 1]!, [t1, d1] = MEASURED[i]!;
    if (min <= t1) return d0 + ((d1 - d0) * (Math.log(min) - Math.log(t0))) / (Math.log(t1) - Math.log(t0));
  }
  return last[1];
}

/** The minutes at which the measurements were made, for the report and the tests. */
export const DAMAGE_MEASURED = MEASURED;
