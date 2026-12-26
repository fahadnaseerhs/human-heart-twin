// The page: numbers on top, the living thing in the middle, its lines below, the controls under them.
import { useEffect, useRef, useState } from "react";
import { patientLabel } from "../data/load";
import type { Person } from "../sim/types";
import { useStore } from "../state/store";
import { DoctorSlot } from "./DoctorSlot";
import { LineNotes } from "./LineNotes";
import { ModeBar } from "./ModeBar";
import { PatientPicker } from "./PatientPicker";
import { PersonForm } from "./PersonForm";
import { effort, sentence, vitals, type Typed } from "./reading";
import { Sentence } from "./Sentence";
import { Stage } from "./Stage";
import { Trends } from "./Trends";
import { usePatient } from "./usePatient";
import { Vitals } from "./Vitals";

export function App() {
  const { patients, chosen, patient, healthy, error, choose } = usePatient();
  const { snapshot, panel, person, history, mode, setPerson } = useStore();
  const [typed, setTyped] = useState<Typed>({});
  const [doctor, setDoctor] = useState(false);
  const [area, setArea] = useState(0);
  const doctorButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const { start, stop } = useStore.getState();
    start();
    return stop;
  }, []);

  const change = (what: Partial<Person>) => {
    setPerson(what);
    setTyped({ ...typed, ...(what.age !== undefined && { age: true }), ...(what.restBpm !== undefined && { restBpm: true }) });
  };
  const open = (id: string) => {
    setTyped({});
    setArea(0);
    choose(id);
  };
  const closeDoctor = () => {
    setDoctor(false);
    setArea(0);
    doctorButton.current?.focus();
  };

  const words = error ? null
    : patients?.length === 0 ? { text: "No patients have been built yet." }
    : snapshot && panel && patient ? sentence(snapshot, panel, person)
    : { text: chosen ? `Reading ${patientLabel(chosen)}…` : "Reading the patient list…" };
  const about = (part: RegExp) => patient?.problems.find((p) => part.test(p));
  const problem = !patient?.exercise ? about(/exercise table was not used/i) : mode === "worst" ? about(/rhythm/i) : undefined;
  const madeUp = patient?.card.source === "made-up" || patient?.exercise?.engine === "made-up" || healthy?.model === "made-up";

  return (
    <div className={doctor && chosen ? "page with-doctor" : "page"}>
      <header>
        <h1>Heart Twin</h1>
        {!!patients?.length && <PatientPicker patients={patients} chosen={chosen} onChoose={open} />}
        {madeUp && <strong className="made-up">Made-up test numbers</strong>}
        <button ref={doctorButton} type="button" className="quiet" aria-expanded={doctor} disabled={!patient}
          onClick={() => (doctor ? closeDoctor() : setDoctor(true))}>For doctors</button>
      </header>
      <Vitals values={vitals(snapshot, patient?.card ?? null, person, typed)} />
      <main>
        <Stage effort={effort(snapshot, panel)} area={area} />
        {/* Tasks 16 and 17: the list of body regions goes first in "left", the control that narrows an artery first in "right". */}
        <div className="left">
          {error && <p className="failure" role="alert">{error}</p>}
          {words && <Sentence {...words} />}
          {problem && <p className="detail">{problem}</p>}
        </div>
        <div className="right">
          {panel && patient && <PersonForm key={patient.id} person={person} typed={typed} peak={panel.peak} onChange={change} />}
        </div>
        <ModeBar ready={!!patient} canExercise={!!patient?.exercise} />
        <section className="trends" aria-label="Last 5 minutes">
          {snapshot && panel && patient?.exercise && (
            <>
              <LineNotes healthy={snapshot.healthy ? healthy : null} snapshot={snapshot} panel={panel} />
              <Trends history={history} healthy={snapshot.healthy !== null} />
            </>
          )}
        </section>
      </main>
      {doctor && patient && <DoctorSlot patientId={patient.id} onPickArea={setArea} onClose={closeDoctor} />}
      <footer>
        {(mode === "attack" || mode === "worst") && <p className="what-if">A what-if. It does not predict when this heart would fail.</p>}
        <p>Research use only. Not for diagnosis or exercise advice.</p>
      </footer>
    </div>
  );
}
