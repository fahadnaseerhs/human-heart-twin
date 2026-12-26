// What the two lines are and how far to trust them, above the graphs.
import type { HealthyModel } from "../data/types";
import type { Panel } from "../sim/session";
import type { Snapshot } from "../sim/types";
import { RISE_S } from "../sim/assumptions";
import { useStore } from "../state/store";
import { SourceTag } from "./SourceTag";

/** The healthy file's own warnings, in the page's words. Each one shows only while the file still says it. */
export function healthyLimits(file: HealthyModel): string[] {
  const { meaning, errors } = file as {
    meaning?: { rise_s?: unknown };
    errors?: Record<"validation" | "test", { breaths_min?: { beats_averaged_curve?: unknown } } | null>;
  };
  const noBetter = [errors?.validation, errors?.test].some((part) => part?.breaths_min?.beats_averaged_curve === false);
  return [
    ...(meaning?.rise_s ? [`The healthy line’s rise time of ${RISE_S} s is assumed.`] : []),
    ...(noBetter ? ["Healthy breathing is no better than an average curve."] : []),
  ];
}

interface LineNotesProps {
  /** The healthy file, when it is in use. */
  healthy: HealthyModel | null;
  snapshot: Snapshot;
  panel: Panel;
}

export function LineNotes({ healthy, snapshot, panel }: LineNotesProps) {
  const healthyProblem = useStore((s) => s.healthyProblem);
  const whatIf = snapshot.mode === "attack" || snapshot.mode === "worst";
  return (
    <div className="line-notes">
      <p>
        <i className="key patient" />Patient{snapshot.patient ? " " : ": not available "}
        {!snapshot.patient ? <SourceTag kind="none">No exercise simulation has been built for this patient, so their line is empty.</SourceTag> : <SourceTag kind="simulated">
          {whatIf ? "Simulated up to the attack; from then on, the word under each number above says which values are assumed." : undefined}
        </SourceTag>}
      </p>
      {healthy ? (
        <>
          <p>
            <i className="key healthy" />Healthy, learned from athletes' treadmill tests{" "}
            <SourceTag kind="learned">
              An equation fitted to athletes' treadmill tests, for this patient's height and weight and the age and sex on this page; blood flow was not recorded in them.
            </SourceTag>
          </p>
          {whatIf && panel.healthyKmh > 0 && <p>The healthy person keeps going at {panel.healthyKmh} km/h</p>}
          <p className="limits">
            {panel.healthyOutside.length > 0 && (
              <span className="notice"><strong>Outside the data this line was learned from.</strong> <span>{panel.healthyOutside.join(" ")}</span> </span>
            )}
            <span>{healthyLimits(healthy).join(" ")}</span>
          </p>
        </>
      ) : (
        <>
          <p>Healthy comparison not available</p>
          {healthyProblem && <p>{healthyProblem}</p>}
        </>
      )}
    </div>
  );
}
