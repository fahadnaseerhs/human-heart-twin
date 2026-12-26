// Our prediction in plain words. Every number is copied from the saved result; the long version is folded away.
import { lazy, Suspense, useEffect, useState } from "react";
import type { Card } from "../data/types";
import { Catch } from "./Catch";
import { Chances } from "./doctor/AiResult";
import { loadScores, type Scores } from "./doctor/files";
import { disease, MEANING, percent, reason } from "./doctor/words";

const Details = lazy(() => import("./doctor/Drawer").then((m) => ({ default: m.Details })));

export function Diagnosis({ card, bodyShown }: { card: Card; bodyShown: boolean }) {
  const [scores, setScores] = useState<Scores | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    loadScores(abort.signal).then(setScores, () => {}); // without the scores that one sentence is left out
    return () => abort.abort();
  }, []);

  const [second] = Object.entries(card.probabilities).filter(([group]) => group !== card.top).sort((a, b) => b[1] - a[1]);
  const chance = card.probabilities[card.top]!;
  const unsure = card.lowConfidence || chance < 0.75;
  return (
    <>
      <div className="answer" data-testid="prediction" data-top={card.top}>
        <p className="detail">From this patient's MRI, our AI predicts</p>
        <p className="big">{disease(card.top)}</p>
        <p className="meaning">{MEANING[card.top]}</p>
        <p>
          {unsure ? "It is not very sure" : "It is sure of this"}: {percent(chance)} chance.
          {unsure && second && ` Its second answer is "${disease(second[0])}", ${percent(second[1])}.`}
        </p>
        <p>
          The doctors recorded: {disease(card.doctors)}. {card.doctors === card.top ? "The AI agrees." : "The AI disagrees."}
        </p>
      </div>
      <div className="why">
        <h3>Chance of each answer</h3>
        <div className="dd dd-inline"><Chances odds={card.probabilities} /></div>
        <h3>What the AI looked at most</h3>
        <ul>{card.reasons.map((r) => <li key={r.feature}>{reason(r)}</li>)}</ul>
        {scores && <p className="detail">On {scores.diagnosis.patients} patients it had not trained on, the AI named the disease correctly {scores.diagnosis.correct} times.</p>}
      </div>
      <details className="fold full" onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>Full details: measurements, MRI scan and method</summary>
        {open && (
          <div className="dd dd-inline">
            <Catch instead={<p>The details could not be opened.</p>}>
              <Suspense fallback={<p>Opening…</p>}><Details patientId={card.pid} showBodyCredit={bodyShown} /></Suspense>
            </Catch>
          </div>
        )}
      </details>
    </>
  );
}
