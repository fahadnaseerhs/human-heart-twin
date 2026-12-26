// Reads the patient list, the healthy model and the chosen patient, and hands them to the store.
import { useEffect, useState } from "react";
import { LoadError, loadHealthy, loadPatient, loadPatients } from "../data/load";
import type { HealthyModel, Patient, PatientRef } from "../data/types";
import { DEFAULT_PERSON } from "../sim/assumptions";
import { useStore } from "../state/store";
import { FIRST_CASE } from "./doctor/words";

const inWords = (error: unknown) => {
  if (error instanceof LoadError) return error.message;
  console.error(error);
  return "Something went wrong while reading the files.";
};

type Read = { id: string } & ({ patient: Patient; healthy: HealthyModel | null } | { error: string });

export function usePatient() {
  const [patients, setPatients] = useState<PatientRef[] | null>(null);
  const [listError, setListError] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  const [read, setRead] = useState<Read | null>(null);
  const [healthyFile] = useState(loadHealthy);

  useEffect(() => {
    loadPatients().then(
      (list) => {
        setPatients(list);
        setChosen((list.find((p) => p.id === FIRST_CASE) ?? list[0])?.id ?? null);
      },
      (error: unknown) => setListError(inWords(error)),
    );
  }, []);

  useEffect(() => {
    if (!chosen) return;
    const abort = new AbortController();
    Promise.all([loadPatient(chosen, abort.signal), healthyFile]).then(
      ([patient, healthy]) => {
        if (abort.signal.aborted) return;
        useStore.getState().open(patient, healthy);
        setRead({ id: chosen, patient, healthy });
      },
      (error: unknown) => {
        if (!abort.signal.aborted) setRead({ id: chosen, error: inWords(error) });
      },
    );
    return () => abort.abort();
  }, [chosen, healthyFile]);

  const now = read?.id === chosen ? read : null;
  return {
    patients,
    chosen,
    patient: now && "patient" in now ? now.patient : null,
    healthy: now && "patient" in now ? now.healthy : null,
    error: listError || (now && "error" in now ? now.error : ""),
    /** Nothing of the last patient may stay on screen: not the numbers, and not what was typed about them. */
    choose(id: string) {
      const { close, setPerson } = useStore.getState();
      close();
      setPerson(DEFAULT_PERSON);
      setRead(null);
      setChosen(id);
    },
  };
}
