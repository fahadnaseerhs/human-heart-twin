import type { PatientRef } from "../data/types";
import { CASES, disease } from "./doctor/words";

/** The diseases that have a built heart, in a fixed order; anything else in the list keeps its own name. */
export const choices = (patients: readonly PatientRef[]) => {
  const known = CASES.filter(([id]) => patients.some((p) => p.id === id)).map(([id, group]) => ({ id, name: disease(group) }));
  return [...known, ...patients.filter((p) => !CASES.some(([id]) => id === p.id)).map((p) => ({ id: p.id, name: p.label }))];
};

export function DiseaseChoice({ patients, chosen, onChoose }: { patients: PatientRef[]; chosen: string | null; onChoose(id: string): void }) {
  return (
    <div className="diseases">
      <div className="choice" role="group" aria-label="Choose a disease">
        {choices(patients).map(({ id, name }) => (
          <button key={id} type="button" aria-pressed={id === chosen} onClick={() => id !== chosen && onChoose(id)}>{name}</button>
        ))}
      </div>
      <p className="detail">One real patient's heart with this disease</p>
    </div>
  );
}
