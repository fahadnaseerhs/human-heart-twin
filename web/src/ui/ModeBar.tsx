// Rest, exercise at a speed, heart attack, worst case.
import { useStore } from "../state/store";
import type { Mode } from "../sim/types";
import { SpeedControl } from "./SpeedControl";

/** The speed when Exercise is chosen before any speed: a walk. */
const FIRST_KMH = 5;
const NAMES: [Mode, string][] = [["rest", "Rest"], ["exercise", "Exercise"], ["attack", "Heart attack"], ["worst", "Worst case"]];

export function ModeBar({ ready, canExercise }: { ready: boolean; canExercise: boolean }) {
  const { mode, kmh, setMode, setKmh } = useStore();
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
        const off = !ready || (id === "exercise" && !canExercise);
        const option = (
          <label key={id} className="mode">
            <input type="radio" name="mode" checked={mode === id} disabled={off} onChange={() => choose(id)} />
            <span>{name}</span>
          </label>
        );
        if (id !== "exercise") return option;
        return (
          <div key={id} className="exercise">
            {option}
            <SpeedControl kmh={mode === "exercise" ? kmh : 0} disabled={off} onChange={setSpeed} />
          </div>
        );
      })}
    </fieldset>
  );
}
