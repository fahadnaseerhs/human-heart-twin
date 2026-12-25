// The skeleton page: the real patient list and what could be read for the chosen one.
import "@fontsource-variable/inter";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { LoadError, loadHealthy, loadHeart, loadPatient, loadPatients, patientLabel } from "./data/load";
import type { Patient, PatientRef } from "./data/types";
import "./styles.css";

type Loaded = { id: string } & ({ patient: Patient; heartBytes: number } | { error: string });

const sentence = (error: unknown) => {
  if (error instanceof LoadError) return error.message;
  console.error(error);
  return "Something went wrong while reading the files.";
};

function Skeleton() {
  const [patients, setPatients] = useState<PatientRef[] | null>(null);
  const [listError, setListError] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [healthy, setHealthy] = useState<boolean | null>(null);

  useEffect(() => {
    loadPatients().then(
      (list) => {
        setPatients(list);
        setChosen(list[0]?.id ?? null);
      },
      (error: unknown) => setListError(sentence(error)),
    );
    void loadHealthy().then((model) => setHealthy(model !== null));
  }, []);

  useEffect(() => {
    if (!chosen) return;
    const abort = new AbortController();
    Promise.all([loadPatient(chosen, abort.signal), loadHeart(chosen, "rest", abort.signal)]).then(
      ([patient, heart]) => setLoaded({ id: chosen, patient, heartBytes: heart.buffer.byteLength }),
      (error: unknown) => {
        if (!abort.signal.aborted) setLoaded({ id: chosen, error: sentence(error) });
      },
    );
    return () => abort.abort();
  }, [chosen]);

  const shown = loaded?.id === chosen ? loaded : null;
  return (
    <main>
      <h1>Heart Twin</h1>
      {listError && <p role="alert">{listError}</p>}
      {patients?.length === 0 && <p>No patients have been built yet.</p>}
      <nav aria-label="Patients">
        {patients?.map((p) => (
          <button key={p.id} type="button" aria-pressed={p.id === chosen} onClick={() => setChosen(p.id)}>
            {p.label}
          </button>
        ))}
      </nav>
      {chosen && (
        <section aria-live="polite">
          {!shown && <p>Reading {patientLabel(chosen)}…</p>}
          {shown && "error" in shown && <p role="alert">{shown.error}</p>}
          {shown && "patient" in shown && (
            <>
              <p>
                {patientLabel(shown.id)} is loaded. Heart shape and motion: {(shown.heartBytes / 1e6).toFixed(1)} MB read.
              </p>
              <p>Exercise table: {shown.patient.exercise ? "loaded" : "not available"}.</p>
              <p>Computed rhythm: {shown.patient.rhythm ? "available" : "not available"}.</p>
              {shown.patient.problems.map((problem) => (
                <p key={problem}>{problem}</p>
              ))}
            </>
          )}
        </section>
      )}
      {healthy !== null && <p>Healthy comparison {healthy ? "loaded" : "not available"}.</p>}
      <p>Research use only. Not for diagnosis or exercise advice.</p>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Skeleton />
  </StrictMode>,
);
