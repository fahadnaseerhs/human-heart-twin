// A what-if: the front artery of this heart shuts. Before and after, with the heart, its numbers and the AI's answer.
import { Suspense, useRef, useState } from "react";
import type { Patient } from "../data/types";
import type { HeartHandle } from "../heart/engine";
import type { Snapshot } from "../sim/types";
import { useStore } from "../state/store";
import { Catch } from "./Catch";
import { answerOf, Chances } from "./doctor/Chances";
import { disease, percent } from "./doctor/words";
import { forHeart } from "./drawing";
import { HeartButtons } from "./HeartButtons";
import { HeartView, NO_DRAWING } from "./HeartSection";
import { SourceTag } from "./SourceTag";
import { useHeart } from "./useHeart";
import { useOnScreen } from "./useOnScreen";

const PRESSURE = "Before: set to 120/80, not measured. After: calculated by the blood flow model.";
const PULSE = "Both are fixed inputs: the scan came without a pulse, and the attack pulse was set to 100.";

export function AttackSection({ patient, snapshot, near }: { patient: Patient; snapshot: Snapshot; near: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const onScreen = useOnScreen(box, false);
  const [handle, setHandle] = useState<HeartHandle | null>(null);
  const [inside, setInside] = useState(false);
  const setMode = useStore((s) => s.setMode);
  const attacked = snapshot.mode === "attack" || snapshot.mode === "worst";
  const { heart, rhythm, error } = useHeart(near, patient, attacked);
  const { attack, work } = patient.story;
  const before = work[0]!, { card } = patient;
  const after = answerOf(attack.ai);
  const rows = [
    { name: "Pumped out each beat", unit: "%", from: Math.round(before.ef_pct), to: Math.round(attack.ef_pct), kind: "simulated" as const,
      why: "Before: from the MRI. After: calculated by a blood flow model in which part of the wall no longer squeezes." },
    { name: "Blood each beat", unit: "mL", from: Math.round(before.pumped_ml), to: Math.round(attack.pumped_ml), kind: "simulated" as const,
      why: "Before: from the MRI. After: calculated by a blood flow model in which part of the wall no longer squeezes." },
    { name: "Blood pressure", unit: "mmHg", from: `${Math.round(before.upper)}/${Math.round(before.lower)}`,
      to: `${Math.round(attack.upper)}/${Math.round(attack.lower)}`, kind: "simulated" as const, why: PRESSURE },
    { name: "Pulse", unit: "a minute", from: Math.round(before.bpm), to: Math.round(attack.bpm), kind: "assumed" as const, why: PULSE },
  ];
  return (
    <div className="attack-grid" data-attack-heart={handle?.state.heart ?? ""}>
      <div className="attack-words">
        <p className="lead">The front artery feeds a large part of the wall. If it shuts, that part gets no blood and almost stops moving.</p>
        <button type="button" className="action" aria-pressed={attacked} onClick={() => setMode(attacked ? "rest" : "attack")}>
          {attacked ? "Open the artery again" : "Shut the front artery"}
        </button>
        <table className="before-after">
          <thead><tr><td /><th scope="col">Before</th><th scope="col">After</th><td /></tr></thead>
          <tbody>
            {rows.map(({ name, unit, from, to, kind, why }) => (
              <tr key={name}>
                <th scope="row">{name} <small>{unit}</small></th>
                <td>{from}</td>
                <td>{attacked ? to : ""}</td>
                <td><SourceTag kind={kind}>{why}</SourceTag></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="attack-heart">
      <div className="heart-box" ref={box}>
        <Catch instead={NO_DRAWING}>
          <Suspense fallback={null}>
            {near && <HeartView heart={heart} rhythm={rhythm} visible={onScreen && heart !== null} pageScrolls name="Heart in the heart attack"
              snapshot={() => { const s = useStore.getState().read(); return s && forHeart(s); }} onHandle={setHandle} />}
          </Suspense>
        </Catch>
        {error && <p className="stage-words" role="alert">{error}</p>}
        {near && !heart && !error && <p className="stage-words">Reading the heart…</p>}
      </div>
      {attacked && <p>Dark wall: gets no blood.{card.flags.LOW_THICKENING?.length ? " Purple wall: was already weak." : ""}</p>}
      {heart && handle && <HeartButtons hearts={[handle]} inside={inside} onInside={setInside} />}
      </div>
      {attacked && after && (
        <div className="attack-ai" data-testid="attack-answer" data-top={after}>
          <h3>What the AI would say then <SourceTag kind="simulated">Our AI's saved answer when it is given the calculated attack numbers instead of the measured ones.</SourceTag></h3>
          <div className="split">
            <div>
              <p className="lead">Before: {disease(card.top)}, {percent(card.probabilities[card.top]!)}.<br />After: {disease(after)}, {percent(attack.ai[after]!)}.</p>
              <p className="detail">
                {after !== "MINF" && "It does not name the attack here. That is a weak point of our AI. "}
                It learned old heart attacks, not fresh ones, so this answer is only a test.
              </p>
            </div>
            <div className="dd dd-inline"><Chances odds={attack.ai} name="Chance of each answer after the attack" /></div>
          </div>
        </div>
      )}
    </div>
  );
}
