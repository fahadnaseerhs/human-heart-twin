// Holds the controls, runs the clock and keeps the last five minutes for the graphs.
// Moving parts call `read()` on every frame; the page itself is only told about twice a second.
import { create } from "zustand";
import { LoadError } from "../data/load";
import type { HealthyModel, Patient } from "../data/types";
import { DEFAULT_PERSON } from "../sim/assumptions";
import { parseHealthy, type Healthy } from "../sim/response";
import { createSession, panel, snapshot, step, type Panel, type Session } from "../sim/session";
import type { Mode, Person, Snapshot } from "../sim/types";

export const HISTORY_SECONDS = 300;
const SAMPLE_SECONDS = 0.5;
export const MAX_KMH = 14;
/** What may be typed; anything else keeps the last valid value. */
export const AGE_LIMITS = [18, 90] as const;
export const REST_BPM_LIMITS = [40, 110] as const;

export type Sample = Pick<Snapshot, "t" | "patient" | "healthy">;

export interface AppState {
  patientId: string | null;
  mode: Mode;
  kmh: number;
  person: Person;
  /** The latest published moment; null until a patient is opened. */
  snapshot: Snapshot | null;
  panel: Panel | null;
  /** Oldest first. */
  history: readonly Sample[];
  /** Why a healthy file that was found is not used; empty otherwise. */
  healthyProblem: string;
  /** This very moment, for anything that moves. */
  read(): Snapshot | null;
  open(patient: Patient, healthy: HealthyModel | null): void;
  close(): void;
  setMode(mode: Mode): void;
  setKmh(kmh: number): void;
  setPerson(change: Partial<Person>): void;
  start(): void;
  stop(): void;
}

const within = (v: number, [low, high]: readonly [number, number]) => v >= low && v <= high;

export const createStore = () =>
  create<AppState>()((set, get) => {
    let session: Session | null = null;
    let frame: number | null = null;
    let lastMs: number | null = null;

    /** Tells the page about this moment, and samples it when half a second has passed. */
    function publish(now: Snapshot) {
      let { history } = get();
      const last = history.at(-1);
      if (!last || now.t - last.t >= SAMPLE_SECONDS - 1e-6) {
        const { t, patient, healthy } = now;
        history = [...history.filter((h) => h.t >= t - HISTORY_SECONDS), { t, patient, healthy }];
      }
      set({ snapshot: now, panel: panel(session!), history });
    }

    function advance(seconds: number, controlled = false) {
      if (!session) return;
      const { mode, kmh, person, snapshot: shown, history } = get();
      const restarted = session.mode === "worst" && mode !== "worst";
      session = step(session, seconds, { mode, kmh, person });
      if (restarted) set({ history: [] });
      const now = snapshot(session);
      const due = now.t - (history.at(-1)?.t ?? -1) >= SAMPLE_SECONDS - 1e-6;
      if (controlled || due || now.stage !== shown?.stage || now.limit !== shown.limit) publish(now);
    }

    function tick(ms: number) {
      frame = requestAnimationFrame(tick);
      const seconds = lastMs === null ? 0 : (ms - lastMs) / 1000;
      lastMs = ms;
      advance(seconds);
    }

    return {
      patientId: null, mode: "rest", kmh: 0, person: { ...DEFAULT_PERSON },
      snapshot: null, panel: null, history: [], healthyProblem: "",
      read: () => session && snapshot(session),
      open(patient, file) {
        let healthy: Healthy | null = null;
        let healthyProblem = "";
        try {
          healthy = file && parseHealthy(file);
        } catch (error) {
          if (error instanceof LoadError) healthyProblem = error.message;
          else {
            console.error(error);
            healthyProblem = "The healthy comparison was not used. Something went wrong while reading it.";
          }
        }
        const model = { exercise: patient.exercise, attack: patient.story.attack, rest: patient.story.work[0]!, size: patient.size, healthy, efPct: patient.card.measured.lv_ef_pct };
        session = createSession(model, get().person);
        set({ patientId: patient.id, mode: "rest", kmh: 0, history: [], healthyProblem });
        publish(snapshot(session));
      },
      close() {
        session = null;
        set({ patientId: null, mode: "rest", kmh: 0, snapshot: null, panel: null, history: [], healthyProblem: "" });
      },
      setMode(mode) {
        // The end of this patient's heart is computed from the exercise simulation; without one there is nothing to show.
        if (mode === "worst" && session && !session.model.exercise) return;
        set({ mode });
        advance(0, true);
      },
      setKmh(kmh) {
        if (!Number.isFinite(kmh)) return;
        set({ kmh: Math.min(Math.max(kmh, 0), MAX_KMH) });
        advance(0, true);
      },
      setPerson(change) {
        const person = { ...get().person };
        if (change.age !== undefined && within(change.age, AGE_LIMITS)) person.age = change.age;
        if (change.restBpm !== undefined && within(change.restBpm, REST_BPM_LIMITS)) person.restBpm = change.restBpm;
        if (change.sex !== undefined) person.sex = change.sex;
        set({ person });
        advance(0, true);
      },
      start() {
        if (frame !== null) return;
        lastMs = null;
        frame = requestAnimationFrame(tick);
      },
      stop() {
        if (frame !== null) cancelAnimationFrame(frame);
        frame = null;
      },
    };
  });

export const useStore = createStore();
