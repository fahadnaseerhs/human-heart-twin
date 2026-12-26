// One page to scroll, one question to a part: this heart, what the AI predicts, a heart attack, and the unfinished body.
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { loadPatient } from "../data/load";
import type { Patient } from "../data/types";
import { useStore } from "../state/store";
import { AttackSection } from "./AttackSection";
import { BodySection, BodyShadow } from "./BodySection";
import { Catch } from "./Catch";
import { Diagnosis } from "./Diagnosis";
import { DiseaseChoice } from "./DiseaseChoice";
import { HEALTHY_CASE } from "./doctor/words";
import "./doctor/doctor.css";
import { useBodySwitch } from "./features";
import { HeartSection } from "./HeartSection";
import { Settings } from "./Settings";
import { useNear } from "./useOnScreen";
import { usePatient } from "./usePatient";

const About = lazy(() => import("./About"));

/** The healthy heart's own file, to compare with. Without it each heart is shown alone. */
function useHealthyPatient(listed: boolean) {
  const [healthy, setHealthy] = useState<Patient | null>(null);
  useEffect(() => {
    if (!listed) return;
    const abort = new AbortController();
    loadPatient(HEALTHY_CASE, abort.signal).then(setHealthy, () => {}); // choosing that heart says what is wrong with its file
    return () => abort.abort();
  }, [listed]);
  return healthy;
}

export function App() {
  const { patients, chosen, patient, healthy: healthyModel, error, choose } = usePatient();
  const { snapshot, panel, person, mode, setMode } = useStore();
  const healthy = useHealthyPatient(!!patients?.some((p) => p.id === HEALTHY_CASE));
  const [bodyOn, setBodyOn] = useBodySwitch();
  const [settings, setSettings] = useState(false);
  const [about, setAbout] = useState(false);
  const [arteryShut, setArteryShut] = useState(false);
  const settingsButton = useRef<HTMLButtonElement>(null), aboutButton = useRef<HTMLButtonElement>(null);
  const diagnosis = useRef<HTMLElement>(null), attack = useRef<HTMLElement>(null);
  const nearDiagnosis = useNear(diagnosis), nearAttack = useNear(attack);

  useEffect(() => {
    const { start, stop } = useStore.getState();
    start();
    return stop;
  }, []);

  const closeSettings = () => {
    setSettings(false);
    settingsButton.current?.focus();
  };
  const closeAbout = () => {
    setAbout(false);
    requestAnimationFrame(() => aboutButton.current?.focus()); // once the page can take the focus again
  };
  const switchBody = (on: boolean) => {
    if (!on) setMode("rest"); // its controls leave the page with it
    setBodyOn(on);
  };
  const madeUp = patient?.card.source === "made-up" || patient?.exercise?.engine === "made-up" || healthyModel?.model === "made-up";
  const words = error || (patients?.length === 0 ? "No hearts have been built yet." : chosen ? "Reading the heart…" : "Reading the list of hearts…");
  const simulated = !!patient?.exercise, body = bodyOn && simulated;

  return (
    <>
      <header inert={about}>
        <h1>Heart Twin</h1>
        {madeUp && <strong className="made-up">Made-up test numbers</strong>}
        <nav aria-label="Parts of the page">
          <a href="#heart">Heart</a>
          <a href="#diagnosis">Diagnosis</a>
          <a href="#attack">Heart attack</a>
          <a href="#body" className={body ? undefined : "dim"}>Body</a>
        </nav>
        <button ref={settingsButton} type="button" className="quiet" aria-expanded={settings}
          onClick={() => (settings ? closeSettings() : setSettings(true))}>Settings</button>
        {settings && <Settings body={bodyOn} simulated={simulated} onBody={switchBody} onClose={closeSettings} />}
      </header>
      <main inert={about}>
        <section id="heart" aria-label="This heart">
          {!!patients?.length && <DiseaseChoice patients={patients} chosen={chosen} onChoose={choose} />}
          {patient ? <HeartSection patient={patient} healthy={healthy} />
            : <p className="stage-words" role={error ? "alert" : undefined}>{words}</p>}
        </section>
        <section id="diagnosis" aria-labelledby="diagnosis-title" ref={diagnosis}>
          <h2 id="diagnosis-title">Diagnosis: what does the AI see?</h2>
          {patient && <Diagnosis key={patient.id} card={patient.card} healthy={healthy?.card ?? null} near={nearDiagnosis} />}
        </section>
        <section id="attack" aria-labelledby="attack-title" ref={attack}>
          <h2 id="attack-title">What if this heart had a heart attack?</h2>
          {patient && <AttackSection key={patient.id} patient={patient} near={nearAttack} onWhatIf={setArteryShut} />}
        </section>
        <section id="body" aria-labelledby="body-title">
          <h2 id="body-title">Body and exercise</h2>
          {body && patient && snapshot && panel
            ? <BodySection key={patient.id} patient={patient} healthy={healthyModel} snapshot={snapshot} panel={panel} person={person} />
            : <BodyShadow simulated={simulated} onSettings={() => setSettings(true)} />}
        </section>
      </main>
      <footer inert={about}>
        {(arteryShut || mode === "attack" || mode === "worst") && <p className="what-if">A simulated what-if, not a prediction for this person.</p>}
        <p>Research use only. Not for diagnosis or exercise advice.</p>
        <button ref={aboutButton} type="button" className="quiet" onClick={() => setAbout(true)}>About and sources</button>
      </footer>
      {about && (
        <Catch instead={<p role="alert">The project report could not be opened.</p>}>
          <Suspense fallback={null}><About onClose={closeAbout} /></Suspense>
        </Catch>
      )}
    </>
  );
}
