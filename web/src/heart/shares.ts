// How much blood each artery's part of the wall pushes out, measured on this heart's own shape: its 16 wall areas, and how
// far each point of the wall moves between full and squeezed.
import type { HeartData, Vec3 } from "../data/types";
import { FED, TERRITORIES, type Territory } from "../sim/live";
import { Arrays } from "./arrays";

export const OWNER = new Int8Array(17).fill(-1); // wall area number to its place in TERRITORIES
TERRITORIES.forEach((k, i) => FED[k].forEach((area) => { OWNER[area] = i; }));

const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** mL that the inner wall of each supply area pushes out in one beat: its surface times how far it moves inwards. */
export function wallShares(data: HeartData): Record<Territory, number> {
  const arrays = new Arrays(data), p = arrays.get("heart_p", "<f4"), index = arrays.get("heart_i", "<u4"), area = arrays.get("heart_s", "u1");
  const { v: dx, s: step } = arrays.scaled("heart_x");
  const { apex, chambers } = data.info, middle = chambers["Left ventricle"]!;
  const along = minus(middle, apex), length = Math.sqrt(dot(along, along)), axis = along.map((x) => x / length) as Vec3;
  const at = (i: number): Vec3 => [p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!];
  const moved = (i: number): Vec3 => [dx[i * 3]! * step, dx[i * 3 + 1]! * step, dx[i * 3 + 2]! * step];
  const plus = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const sum = [0, 0, 0];
  for (let t = 0; t < index.length; t += 3) {
    const [i, j, k] = [index[t]!, index[t + 1]!, index[t + 2]!], owner = OWNER[area[i]!]!;
    if (owner < 0 || !area[j] || !area[k]) continue;
    const a = at(i), b = at(j), c = at(k), full = cross(minus(b, a), minus(c, a));
    const centre = plus(plus(a, b), c).map((x) => x / 3) as Vec3;
    const height = Math.max(0.25 * length, dot(minus(centre, apex), axis));
    // The inner wall is the side whose surface looks at the chamber's axis.
    if (dot(full, minus(plus(apex, axis.map((x) => x * height) as Vec3), centre)) <= 0) continue;
    const [u, v, w] = [moved(i), moved(j), moved(k)], A = plus(a, u), B = plus(b, v), C = plus(c, w);
    const tight = cross(minus(B, A), minus(C, A)), move = plus(plus(u, v), w).map((x) => x / 3) as Vec3;
    sum[owner]! += dot(plus(full, tight).map((x) => x / 4) as Vec3, move) / 1000;
  }
  return Object.fromEntries(TERRITORIES.map((k, i) => [k, Math.max(0, sum[i]!)])) as Record<Territory, number>;
}
