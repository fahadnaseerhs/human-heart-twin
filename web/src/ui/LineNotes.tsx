// What the two lines are and how far to trust them, above the graphs.
import { useState } from "react";
import type { ExerciseTable, HealthyModel } from "../data/types";
import type { Panel } from "../sim/session";
import type { Snapshot } from "../sim/types";
import { useStore } from "../state/store";
import { outsideLearnedRange } from "./healthyRange";
import { SourceTag } from "./SourceTag";

/** Seconds the healthy person has held this speed. */
function useHeld(kmh: number, t: number) {
  const [since, setSince] = useState({ kmh, t });
  if (since.kmh !== kmh || since.t > t) setSince({ kmh, t });
  return t - since.t;
}

interface LineNotesProps {
  /** The healthy file, when it is in use. */
  healthy: HealthyModel | null;
  table: ExerciseTable | null;
  snapshot: Snapshot;
  panel: Panel;
}

export function LineNotes({ healthy, table, snapshot, panel }: LineNotesProps) {
  const { person, healthyProblem } = useStore();
  const kmh = panel.healthyKmh;
  const steadyS = useHeld(kmh, snapshot.t);
  const outside = healthy && table &&
    outsideLearnedRange(healthy, { age: person.age, sex: person.sex, heightCm: table.height_cm, weightKg: table.weight_kg, kmh, steadyS });
  const whatIf = snapshot.mode === "attack" || snapshot.mode === "worst";
  return (
    <div className="line-notes">
      {snapshot.patient && (
        <p><i className="key patient" />Patient <SourceTag kind="simulated">
          {whatIf ? "Simulated up to the attack; from then on, the word under each number above says which values are assumed." : undefined}
        </SourceTag></p>
      )}
      {snapshot.healthy ? (
        <p>
          <i className="key healthy" />Healthy, learned from athletes' treadmill tests{" "}
          <SourceTag kind="learned">
            An equation fitted to athletes' treadmill tests, for this patient's height and weight and the age and sex on this page; blood flow was not recorded in them.
          </SourceTag>
        </p>
      ) : table && <p>Healthy comparison not available</p>}
      {!snapshot.healthy && healthyProblem && <p>{healthyProblem}</p>}
      {snapshot.healthy && whatIf && kmh > 0 && <p>The healthy person keeps going at {kmh} km/h</p>}
      {snapshot.healthy && outside && <p className="notice">Outside the data this line was learned from</p>}
      {snapshot.healthy && outside === null && <p className="notice">How far this line can be trusted is not known</p>}
    </div>
  );
}
