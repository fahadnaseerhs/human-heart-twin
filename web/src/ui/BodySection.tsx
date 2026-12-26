// The body in exercise. It stays in the shadow until this patient has an exercise simulation and it is switched on.
import { lazy, Suspense, useRef, useState } from "react";
import type { HealthyModel, Patient } from "../data/types";
import type { Panel } from "../sim/session";
import type { Person, Snapshot } from "../sim/types";
import { useStore } from "../state/store";
import { Catch } from "./Catch";
import { bodyLabel, effort, forBody } from "./drawing";
import { LineNotes } from "./LineNotes";
import { ModeBar } from "./ModeBar";
import { PersonForm } from "./PersonForm";
import { sentence, vitals, type Typed } from "./reading";
import { Sentence } from "./Sentence";
import { Trends } from "./Trends";
import { useOnScreen } from "./useOnScreen";
import { Vitals } from "./Vitals";

const Body = lazy(() => import("../body/Body").then((m) => ({ default: m.Body })));

/** The part that is not finished, in the shadow: what it will be, and no numbers. */
export function BodyShadow({ simulated, onSettings }: { simulated: boolean; onSettings(): void }) {
  return (
    <div className="shadow">
      <img src={`${import.meta.env.BASE_URL}body/still.webp`} alt="" loading="lazy" />
      <div>
        <p className="big">{simulated ? "Switched off" : "Not ready yet"}</p>
        <p>This part will show the body walking and running, and how this heart copes.</p>
        <div className="locked">
          {["Exercise", "Worst case", "Arteries"].map((name) => <button key={name} type="button" disabled>{name}</button>)}
        </div>
        <button type="button" className="quiet" onClick={onSettings}>Open Settings</button>
      </div>
    </div>
  );
}

interface BodySectionProps {
  patient: Patient;
  healthy: HealthyModel | null;
  snapshot: Snapshot;
  panel: Panel;
  person: Person;
}

export function BodySection({ patient, healthy, snapshot, panel, person }: BodySectionProps) {
  const { history, setPerson, mode } = useStore();
  const box = useRef<HTMLDivElement>(null);
  const onScreen = useOnScreen(box);
  const [typed, setTyped] = useState<Typed>({});
  const [drawn, setDrawn] = useState(false);
  const change = (what: Partial<Person>) => {
    setPerson(what);
    setTyped({ ...typed, ...(what.age !== undefined && { age: true }), ...(what.restBpm !== undefined && { restBpm: true }) });
  };
  const about = (part: RegExp) => patient.problems.find((p) => part.test(p));
  const problem = !patient.exercise ? about(/exercise table was not used/i) ?? about(/height and weight/i) : mode === "worst" ? about(/rhythm/i) : undefined;
  const label = bodyLabel(snapshot);
  return (
    <>
      <Vitals values={vitals(snapshot, patient.card, person, typed)} />
      <div className="body-grid">
        <div className="stage" ref={box} data-body={drawn ? "ready" : "loading"}>
          <div className="drawing">
            <Catch instead={<p className="stage-words">The body could not be drawn in this browser.</p>}>
              {!drawn && <p className="stage-words">Reading the body…</p>}
              <Suspense fallback={null}>
                <Body onDrawn={() => setDrawn(true)} effort={effort(snapshot, panel, person)} visible={onScreen}
                  snapshot={() => { const s = useStore.getState(); return forBody(s.read() ?? snapshot, (s.panel ?? panel).healthyKmh); }} />
              </Suspense>
            </Catch>
          </div>
          {label && <p className="stage-label" data-testid="stage-label">{label}</p>}
        </div>
        <div className="left">
          <Sentence {...sentence(snapshot, panel, person)} />
          {problem && <p className="detail">{problem}</p>}
        </div>
        <div className="right"><PersonForm person={person} typed={typed} peak={panel.peak} onChange={change} /></div>
        <ModeBar ready simulated={!!patient.exercise} />
        <section className="trends" aria-label="Last 5 minutes">
          <LineNotes healthy={snapshot.healthy ? healthy : null} snapshot={snapshot} panel={panel} />
          {(snapshot.patient || snapshot.healthy) && <Trends history={history} healthy={snapshot.healthy !== null} patient={snapshot.patient !== null} />}
        </section>
      </div>
    </>
  );
}
