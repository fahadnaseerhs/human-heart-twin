// What the page assumes about the person until someone types it, and the peak pulse that follows from it.
import { useId, useState } from "react";
import type { Panel } from "../sim/session";
import type { Person } from "../sim/types";
import { AGE_LIMITS, REST_BPM_LIMITS } from "../state/store";
import type { Typed } from "./reading";
import { SourceTag } from "./SourceTag";

interface NumberBoxProps {
  label: string;
  value: number;
  limits: readonly [number, number];
  /** Shown when the typed text is not a whole number inside the limits. */
  message: string;
  typed: boolean;
  why: string;
  onValue(value: number): void;
}

/** Takes a value on Enter or when left. Anything else goes back to the last valid value, and says what is allowed. */
function NumberBox({ label, value, limits: [low, high], message, typed, why, onValue }: NumberBoxProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const [wrong, setWrong] = useState(false);
  const id = useId();
  const commit = () => {
    if (draft === null) return;
    const text = draft.trim();
    const ok = /^\d{1,3}$/.test(text) && Number(text) >= low && Number(text) <= high;
    if (ok) onValue(Number(text));
    setWrong(!ok);
    setDraft(null);
  };
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} type="text" inputMode="numeric" autoComplete="off" value={draft ?? value} aria-invalid={wrong}
        aria-describedby={wrong ? `${id}-wrong` : undefined}
        onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()} />
      {typed ? <span className="typed">Typed</span> : <SourceTag kind="assumed">{why}</SourceTag>}
      {wrong && <p className="wrong" id={`${id}-wrong`} role="alert">{message}</p>}
    </div>
  );
}

interface PersonFormProps {
  person: Person;
  typed: Typed;
  peak: Panel["peak"];
  onChange(change: Partial<Person>): void;
}

export function PersonForm({ person, typed, peak, onChange }: PersonFormProps) {
  const id = useId();
  const weak = peak.source === "MECKI 2022";
  return (
    <fieldset className="person">
      <legend>This person</legend>
      <NumberBox label="Age" value={person.age} limits={AGE_LIMITS} message={`Enter an age from ${AGE_LIMITS.join(" to ")}`}
        typed={!!typed.age} why="The page starts from age 55 for every patient. Type the real age to replace it."
        onValue={(age) => onChange({ age })} />
      <NumberBox label="Resting pulse" value={person.restBpm} limits={REST_BPM_LIMITS}
        message={`Enter a resting pulse from ${REST_BPM_LIMITS.join(" to ")}`} typed={!!typed.restBpm}
        why="The page starts from a resting pulse of 67 for every patient. Type the real one to replace it."
        onValue={(restBpm) => onChange({ restBpm })} />
      <div className="field">
        <label htmlFor={id}>Sex</label>
        <select id={id} value={person.sex ?? ""} onChange={(e) => onChange({ sex: (e.target.value || null) as Person["sex"] })}>
          <option value="">not given</option>
          <option value="female">female</option>
          <option value="male">male</option>
        </select>
        {person.sex ? <span className="typed">Typed</span>
          : <SourceTag kind="assumed">While sex is not given, the healthy line is the average of a woman's and a man's line.</SourceTag>}
      </div>
      <div className="peak">
        <p>Peak pulse <strong>about {Math.round(peak.low)}–{Math.round(peak.high)}</strong></p>
        <SourceTag kind="assumed">
          {weak
            ? "Worked out from age, resting pulse and the share pumped out; that an equation made from other patients fits this one is assumed."
            : `Worked out from age alone; that an equation made from other people fits this one is assumed.${
              peak.spreadSource === "treadmill tests" ? " The width of the range comes from athletes' treadmill tests." : ""}`}
        </SourceTag>
        <p className="source">{weak ? "Estimate, MECKI 2022, from heart failure patients on beta-blockers" : "Estimate, Tanaka 2001, from healthy adults"}</p>
      </div>
    </fieldset>
  );
}
