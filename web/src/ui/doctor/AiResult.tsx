// The saved machine-learning answer. Every number is copied from bundle.json (or, for the heart-attack what-if,
// from the heart file) and nothing is worked out here.
import type { Card } from "../../data/types";
import type { Mode } from "../../sim/types";
import type { Result, Scores } from "./files";
import { DISEASE, disease, percent, reason } from "./words";

interface Props {
  patientId: string;
  result: Result;
  /** From the heart file; absent when that file cannot be used. */
  card?: Card;
  /** The answer to the simulated heart attack, from the heart file. */
  attackAi?: Record<string, number>;
  mode: Mode;
  scores: Scores | null;
}

const ranked = (odds: Record<string, number>) => Object.entries(odds).sort((a, b) => b[1] - a[1]);
const ml = (x: number) => `${Math.round(x)} mL`;

export function Chances({ odds }: { odds: Record<string, number> }) {
  return (
    <ul className="dd-chances" aria-label="Chance of each answer">
      {ranked(odds).map(([group, p]) => (
        <li key={group} data-chance={group}>
          <span>
            {disease(group)} <small>{DISEASE[group]?.[1]}</small>
          </span>
          <meter min={0} max={1} value={p} aria-label={disease(group)} />
          <span data-testid="percent">{percent(p)}</span>
        </li>
      ))}
    </ul>
  );
}

function scanWarning(flag: string) {
  if (flag.includes("STEP"))
    return "Scan warning: the measured volume jumps between some pictures, so the beat was smoothed.";
  if (flag.includes("ED_SHIFT"))
    return "Scan warning: the fullest moment was found in a different picture than the one the dataset names.";
  return `Scan warning: ${flag}`;
}

function Heading({ lead, top, odds }: { lead: string; top: string; odds: Record<string, number> }) {
  return (
    <>
      <p className="dd-soft">{lead}</p>
      <p className="dd-answer">{disease(top)}</p>
      <p className="dd-soft">
        {DISEASE[top]?.[1]} · {percent(odds[top]!)} chance
      </p>
    </>
  );
}

/** What the heart file's measurements say may be wrong. */
function CardWeakPoints({ card }: { card: Card }) {
  const m = card.measured;
  const gap = Math.abs(m.lv_sv_ml - m.rv_sv_ml);
  return (
    <>
      {gap > 0.15 * Math.max(m.lv_sv_ml, m.rv_sv_ml) && (
        <li>
          The left side pumps {ml(m.lv_sv_ml)} per beat and the right {ml(m.rv_sv_ml)}. In a real body they must match
          over time. This may be an outlining error or a leaking valve.
        </li>
      )}
      {card.scanWarnings.map((flag) => (
        <li key={flag}>{scanWarning(flag)}</li>
      ))}
      {card.usualArtery && (
        <li>
          Most of the weak areas are usually fed by the {card.usualArtery}. This MRI does not show arteries, so we
          cannot say if it is blocked.
        </li>
      )}
    </>
  );
}

export default function AiResult({ patientId, result, card, attackAi, mode, scores }: Props) {
  if (mode === "worst")
    return (
      <div data-testid="ai-answer">
        <p className="dd-answer">No answer</p>
        <p>The AI judges how a heart squeezes. This heart no longer squeezes, so there is nothing for it to judge.</p>
        <p>
          At rest it said: {disease(result.top)}, {percent(result.probabilities[result.top]!)} chance.
        </p>
      </div>
    );

  if (mode === "attack") {
    const top = attackAi && ranked(attackAi)[0]?.[0];
    if (!attackAi || !top)
      return (
        <div data-testid="ai-answer">
          <p>The heart file holds no AI answer for this attack.</p>
          <p>
            Before the attack it said: {disease(result.top)}, {percent(result.probabilities[result.top]!)} chance.
          </p>
        </div>
      );
    return (
      <div data-testid="ai-answer" data-top={top}>
        <Heading lead="If this attack happened, our AI would say" top={top} odds={attackAi} />
        <Chances odds={attackAi} />
        <p>
          Before the attack it said: {disease(result.top)}, {percent(result.probabilities[result.top]!)} chance. The attack
          is simulated. The AI learned old heart attacks, not fresh ones, so this answer is only a test.
        </p>
        {top !== "MINF" && <p>It does not name the attack here. That is a weak point of our AI.</p>}
      </div>
    );
  }

  const differs =
    card &&
    (card.top !== result.top || Object.entries(result.probabilities).some(([group, p]) => card.probabilities[group] !== p));
  const sure = result.probabilities[result.top]!;
  const own = scores?.outlines.each[patientId];
  return (
    <div data-testid="ai-answer" data-top={result.top}>
      <Heading lead="The AI looked at measurements from the MRI and says" top={result.top} odds={result.probabilities} />
      <Chances odds={result.probabilities} />
      {differs && (
        <p role="alert">
          The saved heart file disagrees with the result file about this answer. The result file is shown. Rebuild the
          heart file.
        </p>
      )}
      <p data-testid="low-confidence">
        Low-confidence flag: {result.lowConfidence ? "Raised. The AI is not sure of this answer." : "Not raised."}
        {!result.lowConfidence && sure < 0.75 && " Still, it is not very sure. Look at the second answer too."}
      </p>
      <p data-testid="unseen">
        {result.unseen
          ? `This patient was in part ${result.fold} of our five-way split (parts 0 to 4). The answer comes from a model that had not seen this patient.`
          : `This patient was in part ${result.fold} of our five-way split. The file does not say that the model had not seen this patient.`}{" "}
        Model: {result.model === "logreg" ? "logistic regression (a weighted sum of the measurements)" : result.model}.
      </p>
      <p data-testid="doctors" data-group={result.doctors}>
        The doctors recorded: {disease(result.doctors)} ({DISEASE[result.doctors]?.[1] ?? result.doctors}).{" "}
        {result.doctors === result.top ? "The AI agrees." : "The AI disagrees."}
      </p>

      {!card && <p>Reasons, volumes and scan warnings come from the heart file, so they are not shown.</p>}
      {card && (
        <>
          <h4>Main reasons</h4>
          <ul>
            {card.reasons.map((r) => (
              <li key={r.feature}>{reason(r)}</li>
            ))}
          </ul>

          <h4>Measured from the MRI, using the AI's outline</h4>
          <dl className="dd-pairs">
            <dt>Left ventricle (main pumping chamber), full (EDV)</dt>
            <dd>{ml(card.measured.lv_edv_ml)}</dd>
            <dt>Left ventricle, squeezed (ESV)</dt>
            <dd>{ml(card.measured.lv_esv_ml)}</dd>
            <dt>Left ejection fraction (share pumped out per beat)</dt>
            <dd>{Math.round(card.measured.lv_ef_pct)}%</dd>
            <dt>Right ventricle (pumps to the lungs), full</dt>
            <dd>{ml(card.measured.rv_edv_ml)}</dd>
            <dt>Right ventricle, squeezed</dt>
            <dd>{ml(card.measured.rv_esv_ml)}</dd>
            <dt>Right ejection fraction</dt>
            <dd>{Math.round(card.measured.rv_ef_pct)}%</dd>
            <dt>Left ventricle muscle weight</dt>
            <dd>{Math.round(card.measured.lv_mass_g)} g</dd>
          </dl>
        </>
      )}

      <h4>Known weak points</h4>
      <ul data-testid="weak-points">
        {card && <CardWeakPoints card={card} />}
        {scores && (
          <li>
            Over {scores.diagnosis.patients} training-set patients, each scored by a model that had not trained on them,
            the AI named the disease correctly {scores.diagnosis.correct} times.
          </li>
        )}
        <li>This is a research result, not a medical diagnosis.</li>
      </ul>

      {scores && (
        <>
          <h4>How good the AI is</h4>
          <dl className="dd-pairs">
            <dt>Outlining the heart: overlap with the experts' drawing (Dice score, 1 is identical), {scores.outlines.patients} patients the model had not trained on</dt>
            <dd>
              {scores.outlines.mean.toFixed(3)}
              {own !== undefined && ` (this patient ${own.toFixed(3)})`}
            </dd>
            <dt>Naming the disease, patients it had not trained on</dt>
            <dd>
              {scores.diagnosis.correct} of {scores.diagnosis.patients}
            </dd>
            <dt>Reading ECGs, a separate test (AUC: 0.5 is guessing, 1 is perfect). Extra pretraining gave no measurable gain. No ECG exists for this patient.</dt>
            <dd>{scores.ecg.macro_auc.toFixed(3)}</dd>
          </dl>
        </>
      )}
    </div>
  );
}
