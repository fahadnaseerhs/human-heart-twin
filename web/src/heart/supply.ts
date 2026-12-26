// Which artery feeds each point of the drawn heart, from the 16 wall areas in its file.
import * as T from "three";
import type { HeartInfo } from "../data/types";
import type { Arrays } from "./arrays";
import { OWNER } from "./shares";

/** For each point of the wall, 0 to 1 for each artery. The borders are smoothed, so the wall does not tear there. */
export function fedPoints(arrays: Arrays): Float32Array {
  const area = arrays.get("heart_s", "u1"), index = arrays.get("heart_i", "<u4"), n = area.length;
  let now = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) if (OWNER[area[i]!]! >= 0) now[i * 3 + OWNER[area[i]!]!] = 1;
  const count = new Float32Array(n);
  for (let round = 0; round < 6; round++) {
    const next = now.slice();
    count.fill(1);
    for (let t = 0; t < index.length; t += 3) for (let e = 0; e < 3; e++) {
      const i = index[t + e]!, j = index[t + ((e + 1) % 3)]!;
      if (!area[i] || !area[j]) continue;
      count[i]!++;
      count[j]!++;
      for (let c = 0; c < 3; c++) {
        next[i * 3 + c]! += now[j * 3 + c]!;
        next[j * 3 + c]! += now[i * 3 + c]!;
      }
    }
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) next[i * 3 + c]! /= count[i]!;
    now = next;
  }
  return now;
}

/** The same through the depth of the wall, as a small 3D map for the cut face, and for the arteries that lie on it. */
export function fedMap(info: HeartInfo, arrays: Arrays, points: Float32Array) {
  const { dim, lo, hi } = info.cut, [nx, ny, nz] = dim, cells = nx * ny * nz;
  const p = arrays.get("heart_p", "<f4"), area = arrays.get("heart_s", "u1");
  let sum = new Float32Array(cells * 4); // three arteries and the number of points
  const cell = (q: ArrayLike<number>, i: number) => {
    const at = [0, 1, 2].map((a) => Math.min(dim[a]! - 1, Math.max(0, Math.floor(((q[i + a]! - lo[a]!) / (hi[a]! - lo[a]!)) * dim[a]!))));
    return at[0]! + nx * (at[1]! + ny * at[2]!);
  };
  for (let i = 0; i < area.length; i++) if (area[i]) {
    const c = cell(p, i * 3) * 4;
    for (let k = 0; k < 3; k++) sum[c + k]! += points[i * 3 + k]!;
    sum[c + 3]!++;
  }
  // Grow into the empty cells between the inner and the outer wall.
  for (let round = 0; round < 6; round++) {
    const next = sum.slice();
    for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
      const c = (x + nx * (y + ny * z)) * 4;
      if (sum[c + 3]) continue;
      for (const d of [4, -4, 4 * nx, -4 * nx, 4 * nx * ny, -4 * nx * ny]) if (sum[c + d + 3]) {
        for (let k = 0; k < 3; k++) next[c + k]! += sum[c + d + k]! / sum[c + d + 3]!;
        next[c + 3]!++;
      }
    }
    sum = next;
  }
  const bytes = new Uint8Array(cells * 4);
  for (let c = 0; c < cells * 4; c += 4) if (sum[c + 3]) for (let k = 0; k < 3; k++) bytes[c + k] = Math.round((255 * sum[c + k]!) / sum[c + 3]!);
  const texture = new T.Data3DTexture(bytes, nx, ny, nz);
  Object.assign(texture, { format: T.RGBAFormat, type: T.UnsignedByteType, minFilter: T.LinearFilter, magFilter: T.LinearFilter, unpackAlignment: 1 });
  texture.needsUpdate = true;
  /** The map's values at a list of points. */
  const read = (q: Float32Array) => {
    const out = new Float32Array(q.length);
    for (let i = 0; i < q.length; i += 3) {
      const c = cell(q, i) * 4;
      for (let k = 0; k < 3; k++) out[i + k] = bytes[c + k]! / 255;
    }
    return out;
  };
  return { texture, read };
}
