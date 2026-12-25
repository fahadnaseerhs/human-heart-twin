// The one list of files the app may read from the bundles folder. The servers and the build both use it,
// so studies, research files, MRI volumes and test patients (101-150) are unreachable by construction.
import { realpath, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// bundle.json, cine.png, the cine outlines and scores.json are listed because the doctor drawer (Task 14) reads them.
const PATIENT = String.raw`patient(?:0\d\d|100)`;
const ALLOWED = new RegExp(
  "^(?:" +
    [
      String.raw`real_heart/(?:index|scores)\.json`,
      String.raw`real_heart/${PATIENT}(?:-attack)?\.(?:json|bin|bin\.gz)`,
      String.raw`real_heart/${PATIENT}-cine\.json`,
      String.raw`${PATIENT}/(?:bundle\.json|cine\.png)`,
      String.raw`exercise/(?:healthy|${PATIENT}|${PATIENT}-rhythm)\.json`,
      String.raw`exercise/${PATIENT}-rhythm\.bin\.gz`,
    ].join("|") +
    ")$",
);

export const bundlesFolder = () =>
  resolve(process.env.HEARTTWIN_BUNDLES || fileURLToPath(new URL("../../viewer/bundles", import.meta.url)));

export const isAllowed = (name) => ALLOWED.test(name);

const same = process.platform === "win32" ? (a, b) => a.toLowerCase() === b.toLowerCase() : (a, b) => a === b;

/**
 * The file for an allowed name, or null when there is none. A link anywhere below `root` is refused, wherever it leads.
 * Any failure other than a missing file is thrown.
 */
export async function bundleFile(root, name) {
  if (!isAllowed(name)) return null;
  try {
    const expected = join(await realpath(root), name);
    const real = await realpath(expected);
    return same(real, expected) && (await stat(real)).isFile() ? real : null;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}
