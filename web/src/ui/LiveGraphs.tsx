// Four graphs that move while the live heart runs: its ECG line and blood pressure now, its pulse and pumping since the start.
import { useEffect, useRef, useState } from "react";
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import type { LiveRun } from "./liveRun";
import { SourceTag } from "./SourceTag";
import { PATIENT_COLOUR } from "./Trends";

interface Spec {
  title: string;
  of: "fast" | "slow";
  row: 1 | 2;
  /** Seconds across, and the scale at first; it grows when the line leaves it. */
  width: number;
  low: number;
  high: number;
  step: number;
  kind: "simulated" | "assumed";
  why: string;
  /** The ECG says which of the twelve leads it is showing, because that follows the artery. */
  lead?: boolean;
}
const GRAPHS: Spec[] = [
  { title: "ECG, mV", of: "fast", row: 1, width: 6, low: -0.5, high: 1.5, step: 0.5, kind: "simulated", lead: true,
    why: "Not this patient's ECG: none was recorded with the scan. When each beat comes is calculated live. The shape of the beat, and what each shut artery does to it, are median beats from real recordings made while a balloon blocked that very artery (STAFF III, PhysioNet). If the rhythm breaks, the line quivers instead at the rate, the size and the fading measured in recordings of people in ventricular fibrillation (vfdb, PhysioNet)." },
  { title: "Blood pressure, mmHg", of: "fast", row: 2, width: 6, low: 0, high: 150, step: 50, kind: "simulated",
    why: "Calculated live, a thousand times for each second of the heart's life. It starts from 120/80, which is assumed." },
  { title: "Pulse, beats a minute", of: "slow", row: 1, width: 120, low: 40, high: 140, step: 20, kind: "simulated",
    why: "Calculated live from how the nerves answer to the blood pressure. The pulse at the start is assumed." },
  { title: "Pumped out each beat, %", of: "slow", row: 2, width: 120, low: 0, high: 80, step: 20, kind: "simulated",
    why: "Calculated live. It starts from the volumes measured on the MRI." },
];
const FONT = '"Inter Variable", system-ui, sans-serif';

function options(g: Spec): uPlot.Options {
  const axis = { stroke: "#a3a3a3", font: `11px ${FONT}`, ticks: { show: false }, gap: 4 };
  return {
    width: 300, height: 100, padding: [8, 8, 0, 0], legend: { show: false }, cursor: { show: false },
    scales: {
      x: { time: false, range: (_, first, last) => {
        const to = Math.max((g.of === "fast" ? 0 : (first ?? 0)) + g.width, last ?? 0);
        return [to - g.width, to];
      } },
      y: { range: (_, low, high) => [Math.min(g.low, Math.floor((low ?? 0) / g.step) * g.step), Math.max(g.high, Math.ceil((high ?? 0) / g.step) * g.step)] },
    },
    axes: [
      { ...axis, size: g.of === "slow" ? 20 : 4, grid: { show: false }, incrs: [30, 60],
        values: (_, at) => at.map((s) => (g.of === "slow" ? `${s} s` : "")) },
      { ...axis, size: 32, grid: { stroke: "#2e2e2e", width: 1 },
        splits: (u) => [u.scales.y!.min!, (u.scales.y!.min! + u.scales.y!.max!) / 2, u.scales.y!.max!] },
    ],
    series: [{}, { stroke: PATIENT_COLOUR, width: 2, points: { show: false } }],
  };
}

function Graph({ spec, run, listen }: { spec: Spec; run: LiveRun; listen: (draw: () => void) => () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [lead, setLead] = useState("II");
  useEffect(() => {
    if (!spec.lead) return;
    const id = setInterval(() => setLead(run.now().lead), 500);
    return () => clearInterval(id);
  }, [spec.lead, run]);
  useEffect(() => {
    const el = box.current!, u = new uPlot(options(spec), [[], []], el);
    const draw = () => {
      const lists = run[spec.of], time = lists[0];
      // Only what the graph is wide enough to show.
      let from = 0;
      if (spec.of === "fast") from = Math.max(0, time.length - spec.width * 100 - 1);
      u.setData([time.slice(from), lists[spec.row].slice(from)]);
    };
    const fit = new ResizeObserver(() => u.setSize({ width: el.clientWidth, height: el.clientHeight }));
    fit.observe(el);
    draw();
    const off = listen(draw);
    return () => {
      off();
      fit.disconnect();
      u.destroy();
    };
  }, [spec, run, listen]);
  return (
    <figure className="graph">
      <figcaption><span>{spec.lead ? `${spec.title}, lead ${lead}` : spec.title}</span><SourceTag kind={spec.kind}>{spec.why}</SourceTag></figcaption>
      <div className="plot" ref={box} role="img" aria-label={`${spec.title}: a line that moves with the simulation. The table beside the heart gives its numbers.`} />
    </figure>
  );
}

/** `listen` calls the graphs each time there is something new to draw. */
export function LiveGraphs({ run, listen }: { run: LiveRun; listen: (draw: () => void) => () => void }) {
  return <div className="graphs live-graphs">{GRAPHS.map((g) => <Graph key={g.title} spec={g} run={run} listen={listen} />)}</div>;
}
