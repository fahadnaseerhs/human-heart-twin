// How the AI reached its answer, in the order it happened. Every number is copied from the saved files.
import { lazy, memo, Suspense, useEffect, useState } from "react";
import { LoadError } from "../data/load";
import type { Card } from "../data/types";
import { Catch } from "./Catch";
import { Compare } from "./Compare";
import { Chances } from "./doctor/Chances";
import { loadBundle, type Result } from "./doctor/files";
import Scan from "./doctor/Scan";
import { disease, percent, reason } from "./doctor/words";

const AllPatients = lazy(() => import("./AllPatients"));

/** The heart file's copy of the answer must be the result file's. */
const differs = (card: Card, r: Result) =>
  card.top !== r.top || Object.entries(r.probabilities).some(([group, p]) => card.probabilities[group] !== p);

/** Kept as it is while the page's clock runs: nothing here changes with it. */
export const Diagnosis = memo(function Diagnosis({ card, healthy, near }: { card: Card; healthy: Card | null; near: boolean }) {
  const [result, setResult] = useState<Result | string | null>(null);
  useEffect(() => {
    if (!near) return;
    const abort = new AbortController();
    loadBundle(card.pid, abort.signal).then(setResult, (error: unknown) => {
      if (abort.signal.aborted) return;
      if (!(error instanceof LoadError)) console.error(error);
      setResult(error instanceof LoadError ? error.message : "The result file could not be read.");
    });
    return () => abort.abort();
  }, [card.pid, near]);

  const saved = typeof result === "string" ? null : result;
  const chance = card.probabilities[card.top]!;
  const [second] = Object.entries(card.probabilities).filter(([group]) => group !== card.top).sort((a, b) => b[1] - a[1]);
  const unsure = card.lowConfidence || chance < 0.75;
  return (
    <>
      <ol className="steps">
        <li>
          <h3>The AI finds the heart</h3>
          <p>This patient's real MRI. The coloured lines are drawn by our first AI.</p>
          {typeof result === "string" && <p role="alert">{result}</p>}
          {saved && <div className="dd dd-inline"><Scan patientId={card.pid} frames={saved.frames} /></div>}
        </li>
        <li>
          <h3>The heart is measured</h3>
          <p>From those lines we measure its size, its squeeze and its wall.</p>
          <Compare card={card} healthy={healthy} />
        </li>
        <li className="wide" data-testid="prediction" data-top={card.top}>
          <h3>A second AI predicts the disease</h3>
          <p className="big">{disease(card.top)}</p>
          <p className="lead">
            {percent(chance)} chance. {unsure ? "It is not very sure." : "It is sure of this answer."}
            {unsure && second && ` Its second answer is "${disease(second[0])}", ${percent(second[1])}.`}
          </p>
          {saved && differs(card, saved) && <p role="alert">The saved files disagree about this answer. Rebuild the heart file.</p>}
          <div className="split">
            <div>
              <h4>Chance of each answer</h4>
              <div className="dd dd-inline"><Chances odds={card.probabilities} /></div>
            </div>
            <div>
              <h4>Its three main reasons</h4>
              <ul>{card.reasons.slice(0, 3).map((r) => <li key={r.feature}>{reason(r)}</li>)}</ul>
            </div>
          </div>
        </li>
        <li className="wide" data-testid="recorded" data-group={card.doctors}>
          <h3>Is the AI's answer correct?</h3>
          <dl className="check">
            <div><dt>Our AI predicted</dt><dd>{disease(card.top)}</dd></div>
            <div><dt>The patient's doctors diagnosed</dt><dd>{disease(card.doctors)}</dd></div>
          </dl>
          <p className="lead">{card.doctors === card.top ? "They match, so the AI was correct." : "They do not match, so the AI was wrong."}</p>
          {saved?.unseen && <p>It was a fair test: the AI learned from other patients and was not shown this one before it answered.</p>}
        </li>
      </ol>
      <section className="everyone" aria-labelledby="everyone-title">
        <h2 id="everyone-title">How often is it right?</h2>
        <Catch instead={<p>The answers for all patients could not be opened.</p>}>
          <Suspense fallback={<p>Opening…</p>}><AllPatients /></Suspense>
        </Catch>
      </section>
    </>
  );
});
