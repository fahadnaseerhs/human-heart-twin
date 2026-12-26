// Test page only: opens one patient in the store, as the real page will, and mounts the doctor drawer.
import "@fontsource-variable/inter";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { loadHealthy, loadPatient } from "../../../src/data/load";
import { useStore } from "../../../src/state/store";
import "../../../src/styles.css";
import Drawer from "../../../src/ui/doctor/Drawer";

const patientId = new URLSearchParams(location.search).get("patient") ?? "patient001";

function Harness() {
  const [ready, setReady] = useState(false);
  const [open, setOpen] = useState(false);
  const [picks, setPicks] = useState<number[]>([]);
  const mode = useStore((s) => s.mode);
  const setMode = useStore((s) => s.setMode);

  useEffect(() => {
    const abort = new AbortController();
    Promise.all([loadPatient(patientId, abort.signal), loadHealthy()]).then(
      ([patient, healthy]) => {
        useStore.getState().open(patient, healthy);
        setReady(true);
      },
      (error: unknown) => {
        if (!abort.signal.aborted) throw error;
      },
    );
    return () => abort.abort();
  }, []);

  return (
    <main>
      <button type="button" disabled={!ready} onClick={() => setOpen(true)}>
        For doctors
      </button>
      {(["rest", "attack", "worst"] as const).map((m) => (
        <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)}>
          {m}
        </button>
      ))}
      <output data-testid="picks">{picks.join(" ")}</output>
      {open && (
        <Drawer patientId={patientId} onPickArea={(n) => setPicks((p) => [...p, n])} onClose={() => setOpen(false)} />
      )}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Harness />
  </StrictMode>,
);
