// Rest, exercise at a speed, heart attack, worst case.
import { useId } from "react";
import { useStore } from "../state/store";
import type { Mode } from "../sim/types";
import { SpeedControl } from "./SpeedControl";

/** The speed when Exercise is chosen before any speed: a walk. */
const FIRST_KMH = 5;
const NAMES: [Mode, string][] = [["rest", "Rest"], ["exercise", "Exercise"], ["attack", "Heart attack"], ["worst", "Worst case"]];

const NO_WORST = "Worst case is off: it is worked out from this patient's exercise simulation, which is not available.";
const NO_EXERCISE = "Exercise is off: there is neither an exercise simulation nor a healthy comparison.";

interface ModeBarProps {
  ready: boolean;
  /** This patient has an exercise simulation. */
  simulated: boolean;
}

export function ModeBar({ ready, simulated }: ModeBarProps) {
  const { mode, kmh, snapshot, panel, setMode, setKmh } = useStore();
  const id0 = useId();
  // Without a simulation only the healthy person moves, and they keep their speed when the patient's artery shuts.
  const moving = simulated ? snapshot?.kmh : panel?.healthyKmh;
  const reasons: Partial<Record<Mode, string>> = !ready || simulated ? {}
    : { worst: NO_WORST, ...(!snapshot?.healthy && { exercise: NO_EXERCISE }) };
  const choose = (next: Mode) => {
    if (next === "exercise" && kmh === 0) setKmh(FIRST_KMH);
    setMode(next);
  };
  const setSpeed = (v: number) => {
    setKmh(v);
    if (mode !== "exercise") setMode("exercise");
  };
  return (
    <fieldset className="modes">
      <legend className="hidden">What the body does</legend>
      {NAMES.map(([id, name]) => {
        const off = !ready || id in reasons;
        const option = (
          <label key={id} className="mode">
            <input type="radio" name="mode" checked={mode === id} disabled={off} aria-describedby={id in reasons ? `${id0}-${id}` : undefined}
              onChange={() => choose(id)} />
            <span>{name}</span>
          </label>
        );
        if (id !== "exercise") return option;
        return (
          <div key={id} className="exercise">
            {option}
            <SpeedControl kmh={moving ?? 0} disabled={off} onChange={setSpeed} />
          </div>
        );
      })}
      {Object.entries(reasons).map(([id, why]) => <p key={id} id={`${id0}-${id}`} className="off">{why}</p>)}
    </fieldset>
  );
}
