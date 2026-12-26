import { DISEASE, disease, percent } from "./words";

const ranked = (odds: Record<string, number>) => Object.entries(odds).sort((a, b) => b[1] - a[1]);
export const answerOf = (odds: Record<string, number>) => ranked(odds)[0]?.[0];

export function Chances({ odds, name = "Chance of each answer" }: { odds: Record<string, number>; name?: string }) {
  return (
    <ul className="dd-chances" aria-label={name}>
      {ranked(odds).map(([group, p]) => (
        <li key={group} data-chance={group}>
          <span>{disease(group)} <small>{DISEASE[group]?.[1]}</small></span>
          <meter min={0} max={1} value={p} aria-label={disease(group)} />
          <span data-testid="percent">{percent(p)}</span>
        </li>
      ))}
    </ul>
  );
}
