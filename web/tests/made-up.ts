// Made-up patients and a made-up healthy model for the page's tests. No number here comes from a person, a model or a
// study. Browser tests answer the page's file requests from here, so nothing of it can be packed into a build.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExerciseTable, HealthyModel, HeartInfo } from "../src/data/types";

const read = (name: string): unknown =>
  JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures/made-up", name), "utf8"));

/** A weak heart: its pulse and flow stop climbing early. */
function weakHeart(): HeartInfo {
  const info = read("real_heart/patient001.json") as HeartInfo;
  info.card.measured = { ...info.card.measured, lv_edv_ml: 240, lv_esv_ml: 178, lv_sv_ml: 62, lv_ef_pct: 26 };
  Object.assign(info.story!.attack, { bpm: 100, full_ml: 240, left_ml: 196, pumped_ml: 44, ef_pct: 18, litres_min: 4.4, upper: 92, lower: 61 });
  return info;
}

function weakTable(): ExerciseTable {
  const table = read("exercise/patient001.json") as ExerciseTable;
  const row = (o2: number, bpm: number, pumped: number, upper: number, lower: number, breaths: number, air: number) => ({
    o2_l_min: o2, bpm, full_ml: 240, left_ml: 240 - pumped, pumped_ml: pumped, ef_pct: (100 * pumped) / 240,
    litres_min: (bpm * pumped) / 1000, upper, lower, breaths_min: breaths, air_l_min: air,
  });
  return {
    ...table, ef_pct: 26,
    rows: [
      row(0.25, 70, 62, 119, 79, 14, 8), row(0.7, 88, 66, 126, 82, 20, 20), row(1.3, 108, 70, 134, 86, 27, 38),
      row(2.2, 131, 71, 142, 91, 36, 66),
    ],
  };
}

export const healthy = (): HealthyModel => ({
  ...(read("exercise/healthy-response.json") as HealthyModel),
  meaning: { rise_s: "Only loosely fixed by these tests." },
  errors: { validation: { breaths_min: { beats_averaged_curve: false } }, test: null },
});

/** patient001 has everything, patient002 has no exercise simulation, patient003's heart file is half-written. */
export function madeUpFiles(): Record<string, unknown> {
  const second = read("real_heart/patient002.json") as HeartInfo;
  return {
    "real_heart/index.json": { hearts: ["patient001", "patient002", "patient003"].map((id) => ({ id, top: "NOR" })) },
    "real_heart/patient001.json": weakHeart(),
    "real_heart/patient002.json": second,
    "real_heart/patient003.json": '{"card": {',
    "patient001/bundle.json": { patient: { pid: "patient001", height_cm: 170, weight_kg: 70 } },
    "patient002/bundle.json": { patient: { pid: "patient002", height_cm: 170, weight_kg: 70 } },
    "exercise/patient001.json": weakTable(),
    "exercise/healthy.json": healthy(),
  };
}

export const bodyOf = (file: unknown) => (typeof file === "string" ? file : JSON.stringify(file));
