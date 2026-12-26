// How likely the rhythm is to break, and when. This is a risk, not a prediction: whether it happens to one person is
// chance, and nothing in this model can say. The page offers it as a possibility and shows the chance so far.
//
// Primary ventricular fibrillation, the chaotic rhythm that kills most people who die in the first hour of a heart
// attack, happened to 3.7% of 9,720 people in GISSI-2, 3.1% within the first 4 hours and 0.6% from 4 to 48 hours
// [Volpi and others, Am J Cardiol 1998;82:265-271]. Of the episodes that do happen, an earlier series of 301 people in
// Florence found 30% within the first hour of the pain, 47.4% within 2 hours and 74% within 6 hours. Between those
// points the share is taken along a straight line against the logarithm of the time.
//
// These are people who reached a hospital alive, so the true early risk is higher: more than half of the deaths from a
// heart attack happen outside hospital, most within the first hour.

/** Of everyone having a heart attack, how many meet the chaotic rhythm at all, in the first two days. */
export const VF_EVER = 0.037;
/** Hours since the pain began, and the share of those episodes that have happened by then. */
const BY: readonly (readonly [number, number])[] = [
  [0, 0], [1, 0.3], [2, 0.474], [4, 3.1 / 3.7], [48, 1],
];

/** The chance that the rhythm has broken by `seconds` after the artery shut, 0 to 1. */
export function chanceBy(seconds: number): number {
  const hours = seconds / 3600;
  if (hours <= 0) return 0;
  const last = BY[BY.length - 1]!;
  if (hours >= last[0]) return VF_EVER * last[1];
  for (let i = 1; i < BY.length; i++) {
    const [h0, s0] = BY[i - 1]!, [h1, s1] = BY[i]!;
    if (hours <= h1) {
      // Below the first hour there is no measured shape, so the share is taken as rising evenly with the time.
      const part = h0 === 0 ? hours / h1 : (Math.log(hours) - Math.log(h0)) / (Math.log(h1) - Math.log(h0));
      return VF_EVER * (s0 + (s1 - s0) * part);
    }
  }
  return VF_EVER * last[1];
}

/** The same in words for the page: "about 1 in 90 by now". */
export function oddsBy(seconds: number): string {
  const p = chanceBy(seconds);
  return p < 0.0005 ? "under 1 in 2000 so far" : `about 1 in ${Math.round(1 / p)} so far`;
}
