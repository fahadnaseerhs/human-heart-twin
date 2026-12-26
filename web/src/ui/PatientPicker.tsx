import type { PatientRef } from "../data/types";

export function PatientPicker({ patients, chosen, onChoose }: { patients: PatientRef[]; chosen: string | null; onChoose(id: string): void }) {
  return (
    <select className="picker" aria-label="Patient" value={chosen ?? ""} onChange={(e) => onChoose(e.target.value)}>
      {patients.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
    </select>
  );
}
