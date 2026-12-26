// One page to scroll: the heart, what our AI predicts, and the body, which stays in the shadow until it is finished.
import { useEffect, useRef, useState } from "react";
import { patientLabel } from "../data/load";
import { useStore } from "../state/store";
import { BodySection, BodyShadow } from "./BodySection";
import { Diagnosis } from "./Diagnosis";
import "./doctor/doctor.css";
import { useBodyPreview } from "./features";
import { HeartSection } from "./HeartSection";
import { PatientPicker } from "./PatientPicker";
import { Settings } from "./Settings";
import { usePatient } from "./usePatient";

export function App() {
  const { patients, chosen, patient, healthy, error, choose } = usePatient();
  const { snapshot, panel, person, mode, setMode } = useStore();
  const [bodyOn, setBodyOn] = useBodyPreview();
  const [settings, setSettings] = useState(false);
  const settingsButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const { start, stop } = useStore.getState();
    start();
    return stop;
  }, []);

  const closeSettings = () => {
    setSettings(false);
    settingsButton.current?.focus();
  };
  const switchBody = (on: boolean) => {
    if (!on && mode !== "attack") setMode("rest"); // its controls leave the page with it
    setBodyOn(on);
  };
  const madeUp = patient?.card.source === "made-up" || patient?.exercise?.engine === "made-up" || healthy?.model === "made-up";
  const words = error || (patients?.length === 0 ? "No patients have been built yet." : chosen ? `Reading ${patientLabel(chosen)}…` : "Reading the patient list…");
  const simulated = !!patient?.exercise;

  return (
    <>
      <header>
        <h1>Heart Twin</h1>
        {!!patients?.length && <PatientPicker patients={patients} chosen={chosen} onChoose={choose} />}
        {madeUp && <strong className="made-up">Made-up test numbers</strong>}
        <nav aria-label="Parts of the page">
          <a href="#heart">Heart</a>
          <a href="#diagnosis">Diagnosis</a>
          <a href="#body" className={bodyOn ? undefined : "dim"}>Body</a>
        </nav>
        <button ref={settingsButton} type="button" className="quiet" aria-expanded={settings}
          onClick={() => (settings ? closeSettings() : setSettings(true))}>Settings</button>
        {settings && <Settings body={bodyOn} simulated={simulated} onBody={switchBody} onClose={closeSettings} />}
      </header>
      <main>
        <section id="heart" aria-label="Heart">
          {patient && snapshot ? <HeartSection patient={patient} snapshot={snapshot} />
            : <p className="stage-words" role={error ? "alert" : undefined}>{words}</p>}
        </section>
        <section id="diagnosis" aria-labelledby="diagnosis-title">
          <h2 id="diagnosis-title">Diagnosis</h2>
          {patient ? <Diagnosis key={patient.id} card={patient.card} bodyShown={bodyOn} /> : <p className="detail">No patient is open.</p>}
        </section>
        <section id="body" aria-labelledby="body-title">
          <h2 id="body-title">Body and exercise</h2>
          {!bodyOn ? <BodyShadow simulated={simulated} onSettings={() => setSettings(true)} />
            : patient && snapshot && panel
              ? <BodySection key={patient.id} patient={patient} healthy={healthy} snapshot={snapshot} panel={panel} person={person} />
              : <p className="detail">No patient is open.</p>}
        </section>
      </main>
      <footer>
        {(mode === "attack" || mode === "worst") && <p className="what-if">A what-if. It does not predict when this heart would fail.</p>}
        <p>Research use only. Not for diagnosis or exercise advice.</p>
      </footer>
    </>
  );
}
