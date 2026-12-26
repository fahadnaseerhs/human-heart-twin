import type { VitalValue } from "./reading";
import { SourceTag } from "./SourceTag";

export function Vitals({ values }: { values: VitalValue[] }) {
  return (
    <section className="vitals" aria-label="Numbers now">
      {values.map(({ name, value, missing = "—", unit, kind, why }, i) => (
        <dl key={i} role="group" aria-label={name}>
          <dt>{name}</dt>
          {value === null ? <dd className={missing.length > 1 ? "missing" : undefined}>{missing}</dd> : <dd>{value}<small> {unit}</small></dd>}
          <SourceTag key={kind} kind={kind}>{why}</SourceTag>
        </dl>
      ))}
    </section>
  );
}
