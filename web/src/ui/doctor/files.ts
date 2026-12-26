// The three files only the doctor drawer reads: the saved ML result, the scan's outlines and the AI scores.
// Same rules as data/load.ts: training patients only, and a damaged file becomes a sentence, never a number.
import { LoadError } from "../../data/load";

const PATIENT_ID = /^patient(0\d\d|100)$/;

export interface Result {
  top: string;
  probabilities: Record<string, number>;
  lowConfidence: boolean;
  model: string;
  doctors: string;
  fold: number;
  /** True only when the file says the answer came from a model trained without this patient. */
  unseen: boolean;
  frames: number;
}

export type Line = [number, number][];
export interface Cine {
  slice: number;
  fold: number;
  frames: Record<"RV" | "MYO" | "LV", Line[]>[];
}

export interface Scores {
  outlines: { mean: number; patients: number; each: Record<string, number> };
  diagnosis: { correct: number; patients: number };
  ecg: { macro_auc: number };
}

type Json = Record<string, unknown>;

function need(ok: unknown, why = "It has a missing or impossible value"): asserts ok {
  if (!ok) throw new LoadError(why);
}
const object = (v: unknown): Json => {
  need(typeof v === "object" && v !== null && !Array.isArray(v), "A part of the file is missing");
  return v as Json;
};
const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const number = (v: unknown) => {
  need(isNumber(v));
  return v;
};
const text = (v: unknown) => {
  need(typeof v === "string", "A part of the file is missing");
  return v;
};

async function read<T>(id: string | null, path: string, what: string, check: (v: Json) => T, signal: AbortSignal): Promise<T> {
  if (id !== null && !PATIENT_ID.test(id)) throw new LoadError(`"${id}" is not a patient of this app.`);
  try {
    let body: unknown;
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}bundles/${path}`, { signal });
      need(response.ok, response.status === 404 ? "The file is missing" : "The file could not be read");
      body = await response.json();
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof LoadError) throw error;
      throw new LoadError("The file is damaged or could not be read");
    }
    return check(object(body));
  } catch (error) {
    if (!(error instanceof LoadError)) throw error;
    throw new LoadError(`${what} could not be used. ${error.message}.`);
  }
}

export const loadBundle = (id: string, signal: AbortSignal) =>
  read<Result>(id, `${id}/bundle.json`, "The result file", (file) => {
    const patient = object(file.patient);
    need(patient.pid === id, "It belongs to another patient");
    const model = object(object(file.modes).model);
    const d = object(model.diagnosis);
    const probabilities = object(d.probabilities);
    need(Object.keys(probabilities).length > 0);
    Object.values(probabilities).forEach(number);
    const top = text(d.top_class);
    need(top in probabilities && typeof d.low_confidence === "boolean");
    const frames = number(patient.n_frames);
    need(Number.isInteger(frames) && frames > 0);
    return {
      top,
      probabilities: probabilities as Record<string, number>,
      lowConfidence: d.low_confidence,
      model: text(d.model_name),
      doctors: text(patient.true_group),
      fold: number(patient.holdout_fold),
      unseen: d.evaluation_mode === "out-of-fold",
      frames,
    };
  }, signal);

export const loadCine = (id: string, frames: number, signal: AbortSignal) =>
  read<Cine>(id, `real_heart/${id}-cine.json`, "The outline file", (file) => {
    need(file.pid === id, "It belongs to another patient");
    need(Array.isArray(file.frames) && file.frames.length === frames, "Its outlines do not match the scan");
    for (const frame of file.frames as unknown[]) {
      const f = object(frame);
      for (const part of ["RV", "MYO", "LV"]) {
        const lines = f[part];
        need(
          Array.isArray(lines) &&
            lines.every((line) => Array.isArray(line) && line.every((p) => Array.isArray(p) && p.length === 2 && p.every(isNumber))),
          "An outline is damaged",
        );
      }
    }
    number(file.slice);
    number(file.fold);
    return file as unknown as Cine;
  }, signal);

export const loadScores = (signal: AbortSignal) =>
  read<Scores>(null, "real_heart/scores.json", "The AI score file", (file) => {
    const outlines = object(file.outlines), diagnosis = object(file.diagnosis);
    number(outlines.mean);
    number(outlines.patients);
    Object.values(object(outlines.each)).forEach(number);
    number(diagnosis.correct);
    number(diagnosis.patients);
    number(object(file.ecg).macro_auc);
    return file as unknown as Scores;
  }, signal);
