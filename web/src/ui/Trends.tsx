// Three graphs of the last five minutes: the healthy line in pale grey, the patient in a warm colour, each named at its end.
import { useEffect, useEffectEvent, useRef, useState, type KeyboardEvent } from "react";
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import { HISTORY_SECONDS, type Sample } from "../state/store";

export const PATIENT_COLOUR = "#f0713f";
export const HEALTHY_COLOUR = "#b9c4cf";
const WORDS_COLOUR = "#fff", QUIET_COLOUR = "#a3a3a3", RULE_COLOUR = "#2e2e2e";
const FONT = '"Inter Variable", system-ui, sans-serif';

type Key = "bpm" | "breathsMin" | "litresMin";
interface GraphSpec {
  key: Key;
  title: string;
  /** Top of the scale at first, and the step by which it grows. */
  top: number;
  step: number;
  digits: number;
  healthy: boolean;
}
const GRAPHS: GraphSpec[] = [
  { key: "bpm", title: "Pulse, beats a minute", top: 200, step: 50, digits: 0, healthy: true },
  { key: "breathsMin", title: "Breathing, breaths a minute", top: 60, step: 20, digits: 0, healthy: true },
  { key: "litresMin", title: "Blood pumped, litres a minute", top: 10, step: 5, digits: 1, healthy: false },
];

type Column = (number | null)[];
/** Time, the patient and, when asked, the healthy line. Null leaves a gap. */
export function columns(history: readonly Sample[], key: Key, healthy: boolean): [number[], ...Column[]] {
  const time = history.map((h) => h.t);
  const patient = history.map((h) => h.patient?.[key] ?? null);
  return healthy ? [time, patient, history.map((h) => (key === "litresMin" ? null : (h.healthy?.[key] ?? null)))] : [time, patient];
}

/** Moves one or two heights at least `gap` apart, inside low to high, keeping their order. */
export function separate(at: number[], gap: number, low: number, high: number): number[] {
  if (at.length < 2 || Math.abs(at[0]! - at[1]!) >= gap) return at;
  const middle = Math.min(Math.max((at[0]! + at[1]!) / 2, low + gap / 2), high - gap / 2);
  const up = middle - gap / 2, down = middle + gap / 2;
  return at[0]! <= at[1]! ? [up, down] : [down, up];
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** A dot and a name with its value where each line ends. */
function nameEnds(u: uPlot, digits: number) {
  const { ctx, bbox } = u, px = window.devicePixelRatio || 1;
  const ends = [["Patient", PATIENT_COLOUR], ["Healthy", HEALTHY_COLOUR]].flatMap(([name, colour], i) => {
    const y = u.data[i + 1]?.at(-1);
    return y == null ? [] : [{ text: `${name} ${y.toFixed(digits)}`, colour: colour!, y: u.valToPos(y, "y", true) }];
  });
  if (!ends.length) return;
  const x = u.valToPos(u.data[0]!.at(-1)!, "x", true);
  const label = separate(ends.map((e) => e.y), 15 * px, bbox.top + 4 * px, bbox.top + bbox.height - 4 * px);
  ctx.save();
  ctx.font = `500 ${12 * px}px ${FONT}`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ends.forEach(({ text, colour, y }, i) => {
    ctx.strokeStyle = ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.arc(x, y, 3 * px, 0, 2 * Math.PI);
    ctx.fill();
    if (Math.abs(label[i]! - y) > 1) {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + 9 * px, label[i]!);
      ctx.stroke();
    }
    ctx.fillStyle = WORDS_COLOUR;
    ctx.fillText(text, x + 12 * px, label[i]!);
  });
  ctx.restore();
}

function options(g: GraphSpec, healthy: boolean, onPoint: (i: number | null) => void): uPlot.Options {
  const axis = { stroke: QUIET_COLOUR, font: `11px ${FONT}`, ticks: { show: false }, gap: 4 };
  const line = (stroke: string): uPlot.Series => ({ stroke, width: 2, points: { show: false } });
  return {
    width: 300, height: 100, padding: [8, 84, 0, 0], legend: { show: false },
    cursor: { y: false, drag: { x: false, y: false }, sync: { key: "trends" }, points: { size: 7 } },
    scales: {
      x: { time: false, range: (_, _low, last) => { const from = Math.max(0, (last ?? 0) - HISTORY_SECONDS); return [from, from + HISTORY_SECONDS]; } },
      y: { range: (_, _low, high) => [0, Math.max(g.top, Math.ceil((high ?? 0) / g.step) * g.step)] },
    },
    axes: [
      { ...axis, size: 20, grid: { show: false }, incrs: [60, 150, 300], values: (_, at) => at.map((s) => `${s / 60} min`) },
      { ...axis, size: 32, grid: { stroke: RULE_COLOUR, width: 1 }, splits: (u) => [0, u.scales.y!.max! / 2, u.scales.y!.max!] },
    ],
    series: [{}, line(PATIENT_COLOUR), ...(healthy ? [line(HEALTHY_COLOUR)] : [])],
    hooks: {
      draw: [(u) => nameEnds(u, g.digits)],
      setCursor: [(u) => onPoint(u.cursor.idx ?? null)],
    },
  };
}

function Graph({ spec, healthy, history }: { spec: GraphSpec; healthy: boolean; history: readonly Sample[] }) {
  const box = useRef<HTMLDivElement>(null);
  const plot = useRef<uPlot | null>(null);
  const [at, setAt] = useState<number | null>(null);
  const both = healthy && spec.healthy;
  const data = columns(history, spec.key, both);
  const latest = useEffectEvent(() => data as uPlot.AlignedData);

  useEffect(() => {
    const el = box.current!;
    const u = new uPlot(options(spec, both, setAt), latest(), el);
    plot.current = u;
    const fit = new ResizeObserver(() => u.setSize({ width: el.clientWidth, height: el.clientHeight }));
    fit.observe(el);
    return () => {
      fit.disconnect();
      u.destroy();
      plot.current = null;
    };
  }, [spec, both]);
  useEffect(() => plot.current?.setData(latest()), [history]);

  const say = (i: number) => {
    const words = ["patient", "healthy"].flatMap((name, k) => {
      const y = data[k + 1]?.[i];
      return y == null ? [] : [`${name} ${y.toFixed(spec.digits)}`];
    });
    return words.join(", ") || "no value";
  };
  const time = data[0], last = time.length - 1;
  const move = (e: KeyboardEvent) => {
    const step = { ArrowLeft: -10, ArrowRight: 10 }[e.key];
    if (e.key !== "Escape" && (!step || last < 0)) return;
    e.preventDefault();
    const i = step ? Math.min(Math.max((at ?? last) + step, 0), last) : null;
    // All the graphs in the group read the same moment.
    for (const u of uPlot.sync("trends").plots) u.setCursor(i === null ? { left: -10, top: -10 } : { left: u.valToPos(time[i]!, "x"), top: 10 });
  };
  return (
    <figure className="graph">
      <figcaption>
        <span>{spec.title}</span>
        <output>{at !== null && at <= last ? `${clock(time[at]!)}  ${say(at)}` : ""}</output>
      </figcaption>
      <div className="plot" ref={box} tabIndex={0} role="group" onKeyDown={move}
        aria-label={`${spec.title}, last 5 minutes. Now: ${last < 0 ? "no value" : say(last)}. Left and right arrows read earlier moments.`} />
    </figure>
  );
}

interface TrendsProps {
  history: readonly Sample[];
  healthy: boolean;
  /** False: this patient has no exercise simulation, so a graph of the patient alone has nothing to draw. */
  patient: boolean;
}

export function Trends({ history, healthy, patient }: TrendsProps) {
  return (
    <div className="graphs">
      {GRAPHS.filter((g) => patient || g.healthy).map((g) => <Graph key={g.key} spec={g} healthy={healthy} history={history} />)}
      {!patient && <p className="detail">Blood pumped: not available. The healthy tests did not record it.</p>}
    </div>
  );
}
