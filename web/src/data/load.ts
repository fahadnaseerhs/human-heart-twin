// Reads the built files and checks them before the page uses a number from them.
// Every failure becomes a plain sentence; a half-written file must never reach the screen as a number.
import type { ExerciseTable, HealthyModel, HeartData, HeartInfo, Patient, PatientRef, RhythmData, RhythmInfo } from "./types";

const DIFFERENT_VERSION = "This file was made by a different version";
const DAMAGED = "The file is damaged or only partly written";
const BAD_NUMBER = "It has a missing or impossible number";
const WRONG_PATIENT = "It belongs to another patient";
/** Training patients only: 101 to 150 are held out and are never opened. */
const PATIENT_ID = /^patient(0\d\d|100)$/;
const SIZES = { "<f4": 4, "<i2": 2, i1: 1, u1: 1, "<u4": 4 } as const;

/** An error whose message can be shown on the page as it is. */
export class LoadError extends Error {
  readonly missing: boolean;
  constructor(message: string, missing = false) {
    super(message);
    this.name = "LoadError";
    this.missing = missing;
  }
}

export const patientLabel = (id: string) => `Patient ${id.slice(-3)}`;

type Json = Record<string, unknown>;

function need(ok: unknown, why: string = BAD_NUMBER): asserts ok {
  if (!ok) throw new LoadError(why);
}
const object = (v: unknown): Json => {
  need(typeof v === "object" && v !== null && !Array.isArray(v), "A part of the file is missing");
  return v as Json;
};
const list = (v: unknown): unknown[] => {
  need(Array.isArray(v), "A part of the file is missing");
  return v;
};
const text = (v: unknown) => need(typeof v === "string", "A part of the file is missing");
const number = (v: unknown): number => {
  need(typeof v === "number" && Number.isFinite(v));
  return v;
};
/** A place or a length in a file: a whole number, not below zero. */
const size = (v: unknown) => need(Number.isInteger(v) && (v as number) >= 0);
const numbers = (from: unknown, keys: string) => {
  const o = object(from);
  for (const k of keys.split(" ")) number(o[k]);
};
const array = (v: unknown, length?: number) => {
  const a = list(v);
  need(length === undefined || a.length === length);
  a.forEach(number);
  return a as number[];
};
/** Rejects a number too large to hold (JSON reads 1e999 as infinity), wherever it sits. */
const allFinite = (v: unknown): void => {
  if (typeof v === "number") number(v);
  else if (typeof v === "object" && v !== null) Object.values(v).forEach(allFinite);
};

/** Fetches a file's bytes. An aborted signal always wins, even if the answer still arrives. */
async function bytes(path: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  let response: Response;
  let body: ArrayBuffer;
  try {
    response = await fetch(`${import.meta.env.BASE_URL}bundles/${path}`, { signal });
    body = await response.arrayBuffer();
  } catch {
    signal?.throwIfAborted();
    throw new LoadError("The file could not be read");
  }
  signal?.throwIfAborted();
  if (!response.ok) {
    if (response.status === 404) throw new LoadError("The file is missing", true);
    throw new LoadError("The file could not be read");
  }
  return body;
}

async function readJson(path: string, signal?: AbortSignal): Promise<unknown> {
  const body = await bytes(path, signal);
  try {
    return JSON.parse(new TextDecoder().decode(body));
  } catch {
    throw new LoadError(DAMAGED);
  }
}

/** Unpacks a gzipped file. Some servers unpack it on the way, so the first two bytes decide. */
async function unpack(body: ArrayBuffer, signal?: AbortSignal): Promise<ArrayBuffer> {
  const head = new Uint8Array(body, 0, Math.min(2, body.byteLength));
  if (head[0] !== 0x1f || head[1] !== 0x8b) return body;
  try {
    const stream = new Blob([body]).stream().pipeThrough(new DecompressionStream("gzip"));
    const out = await new Response(stream).arrayBuffer();
    signal?.throwIfAborted();
    return out;
  } catch {
    signal?.throwIfAborted();
    throw new LoadError(DAMAGED);
  }
}

/** Turns a failed check into "<lead> <why>."; aborts and programming errors pass through untouched. */
function explain(error: unknown, lead: string, missing: string): LoadError {
  if (!(error instanceof LoadError)) throw error;
  return new LoadError(error.missing ? missing : `${lead} ${error.message}.`, error.missing);
}

export async function loadPatients(): Promise<PatientRef[]> {
  try {
    const index = object(await readJson("real_heart/index.json"));
    return list(index.hearts)
      .map((h) => object(h).id)
      .filter((id): id is string => typeof id === "string" && PATIENT_ID.test(id))
      .map((id) => ({ id, label: patientLabel(id) }));
  } catch (error) {
    throw explain(error, "The patient list could not be used.", "The patient list has not been built yet.");
  }
}

function checkHeart(value: unknown, name: string): HeartInfo {
  const info = object(value);
  need(info.name === name, WRONG_PATIENT);
  numbers(info, "reach step ventClock atrialSignal");
  array(info.beat);
  array(info.face, 3);
  array(info.apex, 3);
  const cut = object(info.cut);
  for (const k of ["dim", "lo", "hi"]) array(cut[k], 3);
  const flow = object(info.flow);
  number(flow.h);
  array(flow.dim, 3);
  array(flow.lo, 3);
  for (const k of ["cells", "gate"]) array(flow[k]);
  Object.values(object(flow.out)).forEach((v) => array(v));
  for (const k of ["pipes", "wires", "arteries", "chambers"]) allFinite(object({ [k]: info[k] ?? null })[k]);
  list(info.pipes);
  for (const k of ["wires", "arteries", "chambers"]) object(info[k]);
  for (const entry of Object.values(object(info.meta))) {
    const [offset, count, type, scale] = list(entry);
    size(offset);
    size(count);
    number(scale);
    need(typeof type === "string" && type in SIZES, DIFFERENT_VERSION);
  }
  return info as unknown as HeartInfo;
}

function checkCard(value: unknown, id: string) {
  const card = object(value);
  need(card.pid === id, WRONG_PATIENT);
  for (const k of ["source", "top", "doctors", "model"]) text(card[k]);
  number(card.fold);
  Object.values(object(card.probabilities)).forEach(number);
  list(card.reasons).forEach((r) => number(object(r).value));
  Object.values(object(card.flags)).forEach((v) => array(v));
  numbers(card.measured, "lv_edv_ml lv_esv_ml lv_sv_ml lv_ef_pct rv_edv_ml rv_esv_ml rv_sv_ml rv_ef_pct lv_mass_g");
  for (const w of list(card.wall).map(object)) {
    numbers(w, "id mm");
    if (w.thickening !== null) number(w.thickening);
  }
  list(card.scanWarnings).forEach(text);
  numbers(card.outlets, "Aorta");
  number(object(card.outlets)["Lung artery"]);
}

const ROW = "bpm full_ml left_ml pumped_ml ef_pct litres_min upper lower";

function checkStory(value: unknown) {
  const story = object(value);
  number(story.reserve);
  const work = list(story.work);
  need(work.length === 3, "A part of the file is missing");
  work.forEach((row) => numbers(row, ROW));
  const attack = object(story.attack);
  numbers(attack, ROW);
  Object.values(object(attack.ai)).forEach(number);
  array(attack.areas);
}

async function readHeartInfo(name: string, what: string, id: string, signal: AbortSignal): Promise<HeartInfo> {
  try {
    const info = checkHeart(await readJson(`real_heart/${name}.json`, signal), name);
    checkCard(info.card, id);
    if (name === id) checkStory(info.story);
    return info;
  } catch (error) {
    throw explain(error, `${what} could not be used.`, `${what} is missing.`);
  }
}

function checkExercise(value: unknown, id: string): ExerciseTable {
  const table = object(value);
  need(table.version === 1, DIFFERENT_VERSION);
  need(table.pid === id, WRONG_PATIENT);
  text(table.engine);
  numbers(table, "height_cm weight_kg ef_pct");
  numbers(table.fit, "full_error_pct ef_error_points");
  array(table.covers_o2_l_min, 2);
  const rows = list(table.rows).map(object);
  need(rows.length > 0, "It has no rows");
  rows.forEach((row) => numbers(row, `o2_l_min breaths_min air_l_min ${ROW}`));
  need(rows.every((row, i) => i === 0 || number(row.o2_l_min) > number(rows[i - 1]!.o2_l_min)), "Its rows are out of order");
  return table as unknown as ExerciseTable;
}

function checkRhythm(value: unknown): RhythmInfo {
  const info = object(value);
  need(info.version === 1, DIFFERENT_VERSION);
  numbers(info, "frames ms_per_frame loop_from");
  const dim = array(info.dim, 3);
  array(info.lo, 3);
  array(info.hi, 3);
  const { frames, ms_per_frame: ms, loop_from: loop } = info as unknown as RhythmInfo;
  need([frames, ...dim].every((n) => Number.isInteger(n) && n > 0) && ms > 0);
  need(Number.isInteger(loop) && loop >= 0 && loop < frames, "Its loop does not fit its frames");
  return info as unknown as RhythmInfo;
}

function checkSize(value: unknown, id: string): Patient["size"] {
  const patient = object(object(value).patient);
  need(patient.pid === id, WRONG_PATIENT);
  const heightCm = number(patient.height_cm), weightKg = number(patient.weight_kg);
  need(heightCm > 0 && weightKg > 0);
  return { heightCm, weightKg };
}

async function optional<T>(path: string, check: (v: unknown) => T, what: string, missing: string, problems: string[], signal: AbortSignal) {
  try {
    return check(await readJson(path, signal));
  } catch (error) {
    problems.push(explain(error, `${what} was not used.`, missing).message);
    return null;
  }
}

/**
 * The patient's saved results and exercise files. The heart's arrays are read separately by loadHeart.
 * Rejects with a LoadError when the heart file is unusable, and with an AbortError once `signal` is aborted.
 */
export async function loadPatient(id: string, signal: AbortSignal): Promise<Patient> {
  if (!PATIENT_ID.test(id)) throw new LoadError(`"${id}" is not a patient of this app.`);
  // Collected separately so that the sentences keep one order, whichever file answers first.
  const exerciseProblems: string[] = [];
  const rhythmProblems: string[] = [];
  const sizeProblems: string[] = [];
  const [info, exercise, rhythm, size] = await Promise.all([
    readHeartInfo(id, `The heart file for ${patientLabel(id)}`, id, signal),
    optional(`exercise/${id}.json`, (v) => checkExercise(v, id), "The exercise table",
      "No exercise table has been built for this patient.", exerciseProblems, signal),
    optional(`exercise/${id}-rhythm.json`, checkRhythm, "The computed rhythm",
      "No computed rhythm has been built for this patient.", rhythmProblems, signal),
    optional(`${id}/bundle.json`, (v) => checkSize(v, id), "The file with the patient's height and weight",
      "The patient's height and weight are not available.", sizeProblems, signal),
  ]);
  signal.throwIfAborted();
  return { id, card: info.card, story: info.story!, exercise, rhythm, size, problems: [...exerciseProblems, ...rhythmProblems, ...sizeProblems] };
}

/** The arrays to draw one heart: at rest, or with its front artery shut. */
export async function loadHeart(id: string, which: "rest" | "attack", signal: AbortSignal): Promise<HeartData> {
  if (!PATIENT_ID.test(id)) throw new LoadError(`"${id}" is not a patient of this app.`);
  const name = which === "attack" ? `${id}-attack` : id;
  const what = `The ${which === "attack" ? "attack " : ""}heart file for ${patientLabel(id)}`;
  // A build holds only the gzipped arrays; the dev server reads the originals.
  const suffix = import.meta.env.PROD ? ".bin.gz" : ".bin";
  try {
    const [info, buffer] = await Promise.all([
      readHeartInfo(name, what, id, signal),
      bytes(`real_heart/${name}${suffix}`, signal).then((body) => unpack(body, signal)),
    ]);
    for (const [offset, count, type] of Object.values(info.meta)) {
      need(offset % SIZES[type] === 0 && offset + count * SIZES[type] <= buffer.byteLength, DAMAGED);
      if (type === "<f4") need(new Float32Array(buffer, offset, count).every(Number.isFinite));
    }
    return { info, buffer };
  } catch (error) {
    // The description has already been worded by readHeartInfo; only the arrays' errors need a lead.
    if (error instanceof LoadError && error.message.startsWith(what)) throw error;
    throw explain(error, `${what} could not be used.`, `${what} is missing.`);
  }
}

export async function loadRhythm(id: string, info: RhythmInfo, signal: AbortSignal): Promise<RhythmData> {
  if (!PATIENT_ID.test(id)) throw new LoadError(`"${id}" is not a patient of this app.`);
  try {
    const buffer = await unpack(await bytes(`exercise/${id}-rhythm.bin.gz`, signal), signal);
    need(buffer.byteLength === info.frames * info.dim[0] * info.dim[1] * info.dim[2], DAMAGED);
    return { info, frames: new Uint8Array(buffer) };
  } catch (error) {
    throw explain(error, "The computed rhythm was not used.", "No computed rhythm has been built for this patient.");
  }
}

/** The healthy comparison, or null when there is none to trust; the reason goes to the console. */
export async function loadHealthy(): Promise<HealthyModel | null> {
  try {
    const model = object(await readJson("exercise/healthy.json"));
    need(model.version === 1, DIFFERENT_VERSION);
    text(model.model);
    need(number(model.peak_spread_bpm) >= 0);
    allFinite(model);
    return model as unknown as HealthyModel;
  } catch (error) {
    console.warn(explain(error, "The healthy comparison was not used.", "No healthy comparison has been built.").message);
    return null;
  }
}
