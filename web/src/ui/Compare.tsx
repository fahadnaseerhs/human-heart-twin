// At most three numbers, each beside the healthy heart's. All are copied from the heart files.
import type { Card } from "../data/types";
import { SourceTag } from "./SourceTag";

const thickest = (card: Card) => Math.max(...card.wall.map((a) => a.mm));

/** A right side problem does not show in the left side's numbers, so that heart is described by its right side. */
export function threeNumbers(card: Card, side: "left" | "right") {
  const m = card.measured, right = side === "right";
  return [
    { name: `Pumped out each beat${right ? ", right side" : ""}`, value: String(Math.round(right ? m.rv_ef_pct : m.lv_ef_pct)), unit: "%",
      why: `The share of its blood the ${side} chamber pumps out in one beat, measured on the MRI.` },
    { name: `Size when full${right ? ", right side" : ""}`, value: String(Math.round(right ? m.rv_edv_ml : m.lv_edv_ml)), unit: "mL",
      why: `How much blood the ${side} chamber holds when it is full, measured on the MRI.` },
    { name: "Thickest part of the wall", value: thickest(card).toFixed(1), unit: "mm",
      why: "The thickest of the 16 areas of the left chamber's wall when the heart is full, measured on the MRI." },
  ];
}

export function Compare({ card, healthy }: { card: Card; healthy: Card | null }) {
  const side = card.doctors === "ARV" ? "right" : "left";
  const beside = healthy && healthy.pid !== card.pid ? threeNumbers(healthy, side) : null;
  return (
    <div className="compare">
      {threeNumbers(card, side).map(({ name, value, unit, why }, i) => (
        <dl key={name} role="group" aria-label={name}>
          <dt>{name}</dt>
          <dd>{value}<small> {unit}</small></dd>
          {beside && <dd className="healthy">Healthy: {beside[i]!.value} {unit}</dd>}
          <SourceTag kind="measured">{why}</SourceTag>
        </dl>
      ))}
    </div>
  );
}
