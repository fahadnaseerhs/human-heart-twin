// The AI's saved answer for all 100 patients, right and wrong. Copied from reports/tables/m6_nested_cv.json.
import answers from "virtual:all-answers";
import { CASES, disease, percent } from "./doctor/words";

type Answer = (typeof answers)[number];
const right = (a: Answer) => a.predicted === a.recorded;

/** "3 were called Healthy heart" for each wrong answer the AI gave to this group. */
export function mistakes(group: readonly Answer[]) {
  const wrong = new Map<string, number>();
  for (const a of group) if (!right(a)) wrong.set(a.predicted, (wrong.get(a.predicted) ?? 0) + 1);
  return [...wrong].map(([called, n]) => `${n} ${n === 1 ? "was" : "were"} called "${disease(called)}"`);
}

export default function AllPatients() {
  const correct = answers.filter(right).length;
  return (
    <div className="all-patients" data-testid="all-patients">
      <p className="big">{correct} right, {answers.length - correct} wrong</p>
      <p>We did the same check for 100 real patients. Each square is one patient. Filled: the AI's answer matched the doctors' diagnosis. Crossed: it did not. The AI was never shown a patient before it answered for them.</p>
      <ul className="groups">
        {CASES.map(([, group]) => {
          const own = answers.filter((a) => a.recorded === group).sort((a, b) => Number(right(b)) - Number(right(a)));
          const wrong = mistakes(own);
          return (
            <li key={group} data-group={group}>
              <strong>{disease(group)}</strong>
              <span className="squares" aria-hidden="true">{own.map((a, i) => <i key={i} className={right(a) ? undefined : "missed"} />)}</span>
              <span>{own.filter(right).length} of {own.length} right{wrong.length > 0 && `. ${wrong.join(", ")}.`}</span>
            </li>
          );
        })}
      </ul>
      <details className="fold">
        <summary>See each patient's answer</summary>
        <div className="dd dd-inline">
          <table>
            <thead><tr><th scope="col">Doctors diagnosed</th><th scope="col">AI predicted</th><th scope="col">Chance it gave</th><th scope="col">Result</th></tr></thead>
            <tbody>
              {[...answers].sort((a, b) => Number(right(a)) - Number(right(b))).map((a, i) => (
                <tr key={i}><td>{disease(a.recorded)}</td><td>{disease(a.predicted)}</td><td>{percent(a.chance)}</td><td>{right(a) ? "Right" : "Wrong"}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
