// Shapes of the files the app reads. Heart files: src/hearttwin/realheart/pack.py and
// scripts/build_real_heart.py. Exercise, rhythm and healthy files: Tasks 5, 8 and 7 of the exercise plan.

export type Vec3 = [number, number, number];

/** A patient in the list. */
export interface PatientRef {
  id: string;
  label: string;
}

/** The saved machine-learning result, copied from the patient's bundle.json when the heart file was built. */
export interface Card {
  pid: string;
  source: string;
  fold: number;
  top: string;
  probabilities: Record<string, number>;
  lowConfidence: boolean;
  doctors: string;
  model: string;
  reasons: { feature: string; label: string; value: number }[];
  flags: Record<string, number[]>;
  usualArtery: string | null;
  measured: Record<
    "lv_edv_ml" | "lv_esv_ml" | "lv_sv_ml" | "lv_ef_pct" | "rv_edv_ml" | "rv_esv_ml" | "rv_sv_ml" | "rv_ef_pct" | "lv_mass_g",
    number
  >;
  wall: { id: number; name: string; mm: number; thickening: number | null }[];
  scanWarnings: string[];
  outlets: { Aorta: number; "Lung artery": number };
}

export interface StoryRow {
  bpm: number;
  full_ml: number;
  left_ml: number;
  pumped_ml: number;
  ef_pct: number;
  litres_min: number;
  upper: number;
  lower: number;
}

/** The older circulation-model story in the heart file: rest, two workloads and a heart attack. */
export interface Story {
  reserve: number;
  work: StoryRow[];
  attack: StoryRow & { ai: Record<string, number>; areas: number[] };
}

/** Where one array sits in the heart's .bin file: byte offset, value count, type, scale. */
export type HeartArray = [offset: number, count: number, type: "<f4" | "<i2" | "i1" | "u1" | "<u4", scale: number];

interface Spot {
  at: Vec3;
  x: Vec3;
  a: Vec3;
}

export interface HeartInfo {
  name: string;
  meta: Record<string, HeartArray>;
  reach: number;
  step: number;
  beat: number[];
  ventClock: number;
  atrialSignal: number;
  cut: { dim: Vec3; lo: Vec3; hi: Vec3 };
  flow: {
    dim: Vec3;
    lo: Vec3;
    h: number;
    cells: number[];
    gate: number[];
    out: Record<"SX" | "SA" | "DX" | "DA", number[]>;
  };
  pipes: { name: string; at: Vec3; dir: Vec3; r: number; blue: boolean; outflow: boolean; ml: Record<string, number> }[];
  wires: Record<string, Vec3>;
  arteries: { clot: Spot; narrow?: Spot; spans: [number, number][]; names: Record<string, Vec3>; width: number[] };
  chambers: Record<string, Vec3>;
  face: Vec3;
  apex: Vec3;
  checks: Record<string, unknown>;
  card: Card;
  /** Absent only from the attack heart, which shares the rest heart's story. */
  story?: Story;
}

/** One heart ready to draw: its description and the arrays it points into. */
export interface HeartData {
  info: HeartInfo;
  buffer: ArrayBuffer;
}

/** exercise/<pid>.json (Task 5). */
export interface ExerciseRow extends StoryRow {
  o2_l_min: number;
  breaths_min: number;
  air_l_min: number;
}

export interface ExerciseTable {
  version: 1;
  pid: string;
  engine: string;
  height_cm: number;
  weight_kg: number;
  ef_pct: number;
  fit: { full_error_pct: number; ef_error_points: number };
  covers_o2_l_min: [number, number];
  /** In rising order of oxygen need; the first row is rest. */
  rows: ExerciseRow[];
}

/** exercise/<pid>-rhythm.json (Task 8). */
export interface RhythmInfo {
  version: 1;
  frames: number;
  ms_per_frame: number;
  /** Cells along x, y, z. */
  dim: Vec3;
  lo: Vec3;
  hi: Vec3;
  loop_from: number;
}

/** exercise/<pid>-rhythm.bin.gz, unpacked: unsigned bytes in (frames, z, y, x) order. */
export interface RhythmData {
  info: RhythmInfo;
  frames: Uint8Array;
}

/**
 * exercise/healthy.json (Task 7). The plan fixes only these names. The file also holds the weights,
 * the validation and test errors and 20 reference cases; whoever reads those adds and checks them.
 */
export interface HealthyModel {
  version: 1;
  model: string;
  peak_spread_bpm: number;
  [more: string]: unknown;
}

export interface Patient {
  id: string;
  card: Card;
  story: Story;
  exercise: ExerciseTable | null;
  /** Recorded with the scan; null when the result file does not give it. */
  size: { heightCm: number; weightKg: number } | null;
  rhythm: RhythmInfo | null;
  /** One plain sentence for each optional file that is missing or unusable. */
  problems: string[];
}
