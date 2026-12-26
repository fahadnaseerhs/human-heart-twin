// "For doctors": a side panel over the page with the AI answer, the MRI, the wall areas and the method.
// It is not modal, so the heart beside it stays usable and can light the touched area.
import { useEffect, useRef, useState } from "react";
import { loadHealthy, loadPatient, LoadError, patientLabel } from "../../data/load";
import type { HealthyModel, Patient } from "../../data/types";
import { useStore } from "../../state/store";
import AiResult from "./AiResult";
import "./doctor.css";
import { loadBundle, loadScores, type Result, type Scores } from "./files";
import Method from "./Method";
import Scan from "./Scan";
import WallMap from "./WallMap";

/** The older page, started with `node viewer/serve.mjs`. It keeps the contours and the measurement workbench. */
const OLD_PAGE = "http://127.0.0.1:5173/";

interface Files {
  patient: Patient | string;
  result: Result | string;
  healthy: HealthyModel | null;
  scores: Scores | null;
}

/** What to show for a failed read. An aborted read is not a failure: its result is thrown away. */
const sentence = (error: unknown) => {
  if (error instanceof LoadError) return error.message;
  if (error instanceof DOMException && error.name === "AbortError") return "";
  console.error(error);
  return "Something went wrong while reading the files.";
};

/** Whether the old page answers. Only asked when this app itself runs on this machine. */
function useOldPage() {
  const [up, setUp] = useState(false);
  useEffect(() => {
    if (!["127.0.0.1", "localhost"].includes(location.hostname)) return;
    const abort = new AbortController();
    // The old server sends no sharing headers, so only "answered or not" can be known.
    fetch(OLD_PAGE, { mode: "no-cors", signal: abort.signal }).then(
      () => setUp(true),
      () => {},
    );
    return () => abort.abort();
  }, []);
  return up;
}

/** Everything behind the short answer. Without `onPickArea` the wall map is left out: the page shows it beside the heart. */
export function Details({ patientId, onPickArea, showBodyCredit }: Omit<Props, "onClose" | "onPickArea"> & Partial<Pick<Props, "onPickArea">>) {
  const [files, setFiles] = useState<Files | null>(null);
  // The session's values count only while it is about this patient.
  const open = useStore((s) => s.patientId === patientId);
  const mode = useStore((s) => (s.patientId === patientId ? s.mode : "rest"));
  const peak = useStore((s) => (s.patientId === patientId ? (s.panel?.peak ?? null) : null));
  const healthyProblem = useStore((s) => s.healthyProblem);

  useEffect(() => {
    const abort = new AbortController();
    const { signal } = abort;
    Promise.all([
      loadPatient(patientId, signal).catch(sentence),
      loadBundle(patientId, signal).catch(sentence),
      loadHealthy(),
      loadScores(signal).catch((error: unknown) => {
        sentence(error);
        return null;
      }),
    ]).then(([patient, result, healthy, scores]) => {
      if (!signal.aborted) setFiles({ patient, result, healthy, scores });
    });
    return () => abort.abort();
  }, [patientId]);

  if (!files) return <p>Reading {patientLabel(patientId)}…</p>;
  const { patient, result, healthy, scores } = files;
  const loaded = typeof patient === "string" ? null : patient;
  return (
    <>
      <section aria-labelledby="dd-ai">
        <h3 id="dd-ai">AI result (learned)</h3>
        {typeof patient === "string" && <p role="alert">{patient}</p>}
        {typeof result === "string" && <p role="alert">{result}</p>}
        {typeof result !== "string" && (
          <AiResult
            patientId={patientId}
            result={result}
            card={loaded?.card}
            attackAi={loaded?.story.attack.ai}
            mode={mode}
            scores={scores}
          />
        )}
      </section>
      <section aria-labelledby="dd-mri">
        <h3 id="dd-mri">MRI scan (measured)</h3>
        {typeof result === "string" ? (
          <p>The scan is not shown without its result file.</p>
        ) : (
          <Scan patientId={patientId} frames={result.frames} />
        )}
      </section>
      {onPickArea && <section aria-labelledby="dd-wall">
        <h3 id="dd-wall">Wall areas (measured)</h3>
        {loaded ? (
          <WallMap
            card={loaded.card}
            attackAreas={loaded.story.attack.areas}
            attacked={mode === "attack" || mode === "worst"}
            onPickArea={onPickArea}
          />
        ) : (
          <p>The wall areas are not available for this patient.</p>
        )}
      </section>}
      <section aria-labelledby="dd-method">
        <h3 id="dd-method">How these numbers are made</h3>
        <Method
          showBodyCredit={!!showBodyCredit}
          exercise={loaded?.exercise ?? null}
          rhythm={Boolean(loaded?.rhythm)}
          peak={peak}
          healthy={healthy}
          healthyProblem={open ? healthyProblem : ""}
        />
      </section>
    </>
  );
}

interface Props {
  showBodyCredit?: boolean;
  patientId: string;
  /** Light this wall area (1 to 16) on the heart; 0 lights none. */
  onPickArea(area: number): void;
  onClose(): void;
}

export default function Drawer({ showBodyCredit = false, patientId, onPickArea, onClose }: Props) {
  const panel = useRef<HTMLDivElement>(null);
  const oldPage = useOldPage();
  // The latest callbacks, so that a new function from the page does not move the focus or clear the heart.
  const calls = useRef({ onPickArea, onClose });
  useEffect(() => {
    calls.current = { onPickArea, onClose };
  });

  // Whatever was lit belongs to the patient being left, or to a drawer that is closing.
  useEffect(() => {
    const current = calls;
    return () => current.current.onPickArea(0);
  }, [patientId]);

  useEffect(() => {
    const opener = document.activeElement;
    const current = calls;
    panel.current?.focus();
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) current.current.onClose();
    };
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("keydown", escape);
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, []);

  return (
    <div ref={panel} className="dd" role="dialog" aria-labelledby="dd-title" tabIndex={-1}>
      <header>
        <h2 id="dd-title">For doctors: {patientLabel(patientId)}</h2>
        <button type="button" onClick={onClose}>
          Close
        </button>
      </header>
      <div className="dd-body">
        <Details showBodyCredit={showBodyCredit} key={patientId} patientId={patientId} onPickArea={(area) => calls.current.onPickArea(area)} />
        <p data-testid="advanced">
          {oldPage ? (
            <>
              <a href={OLD_PAGE} target="_blank" rel="noreferrer">
                Advanced tools
              </a>{" "}
              (contours and the measurement workbench, on the older page)
            </>
          ) : (
            <>
              Advanced tools (contours and the measurement workbench) are on the older page, which is not running. Start
              it with <code>node viewer/serve.mjs</code> in the heart-twin folder, then open 127.0.0.1:5173.
            </>
          )}
        </p>
      </div>
      {/* Outside the scrolling part: it must be on screen while anything above is read. */}
      <footer>Research use only. Not for diagnosis or exercise advice.</footer>
    </div>
  );
}
