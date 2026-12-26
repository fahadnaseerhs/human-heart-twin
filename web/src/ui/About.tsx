// The project report, as it is written in docs/PROJECT_REPORT.md: credits, method, assumptions and weak points.
import { useEffect, useRef, type ReactNode } from "react";
import report from "virtual:project-report";

const LINK = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|\*\*([^*]+)\*\*/g;
function words(line: string): ReactNode[] {
  const out: ReactNode[] = [];
  let from = 0;
  for (const m of line.matchAll(LINK)) {
    out.push(line.slice(from, m.index), m[2] ? <a key={m.index} href={m[2]} target="_blank" rel="noreferrer">{m[1]}</a> : <strong key={m.index}>{m[3]}</strong>);
    from = m.index + m[0].length;
  }
  return [...out, line.slice(from)];
}
const cells = (row: string) => row.split("|").slice(1, -1).map((c) => c.trim());

/** Only what the report uses: headings, lists, one table, links and bold. */
function block(text: string, key: number) {
  const heading = /^(#{1,4}) (.*)$/.exec(text);
  if (heading) {
    const Tag = (["h2", "h3", "h4", "h5"] as const)[heading[1]!.length - 1]!;
    return <Tag key={key} id={key === 0 ? "about-title" : undefined}>{heading[2]}</Tag>;
  }
  const lines = text.split("\n");
  if (text.startsWith("- ")) return <ul key={key}>{lines.map((l, i) => <li key={i}>{words(l.slice(2))}</li>)}</ul>;
  if (text.startsWith("|")) {
    const [head, , ...rows] = lines;
    return (
      <table key={key}>
        <thead><tr>{cells(head!).map((c, i) => <th key={i} scope="col">{c}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{cells(r).map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
      </table>
    );
  }
  return <p key={key}>{words(lines.join(" "))}</p>;
}

export default function About({ onClose }: { onClose(): void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), []);
  return (
    <div className="about dd dd-inline" role="dialog" aria-modal="true" aria-labelledby="about-title" tabIndex={-1} ref={box}
      onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
      <button type="button" className="close" onClick={onClose}>Close</button>
      <div>{report.replaceAll("\r\n", "\n").trim().split(/\n{2,}/).map(block)}</div>
    </div>
  );
}
