// Development only. Every number here is made up; the page's own numbers come from src/sim.
// ?kmh=9&bpm=140&breaths=34&air=70&effort=0.8&stage=steady&breath=0.4&beat=0.35&at=2.5&none (beat, breath: hold a phase; at: hold a moment; none: no simulation)
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import type { Snapshot } from "../sim/types";
import { Body } from "./Body";

const asked = new URLSearchParams(location.search);
const number = (name: string, other: number) => (asked.has(name) ? Number(asked.get(name)) : other);
const kmh = number("kmh", 9);
const bpm = number("bpm", 65 + kmh * 7.5);
const breaths = number("breaths", 14 + kmh * 1.9);
const air = asked.get("air") === "none" ? null : number("air", 7 + kmh * 6);

const began = performance.now();
let first = true;
const made = (): Snapshot => {
  const t = asked.has("at") ? (first ? 0 : number("at", 1)) : (performance.now() - began) / 1000;
  first = false;
  return {
    t, mode: "exercise", kmh: (window as { kmh?: number }).kmh ?? kmh,
    patient: asked.has("none") ? null : { bpm, breathsMin: breaths, airLMin: air, litresMin: 5 + kmh, efPct: 60, upper: 120, lower: 80 },
    healthy: null, limit: null,
    resting: null, chaosAt: null, healthyBeatPhase: 0, healthyBreathPhase: 0,
    stage: (window as { stage?: Snapshot["stage"] }).stage ?? ((asked.get("stage") ?? "steady") as Snapshot["stage"]),
    beatPhase: number("beat", ((t * bpm) / 60) % 1),
    breathPhase: number("breath", ((t * breaths) / 60) % 1),
  };
};

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Body snapshot={made} effort={asked.get("effort") === "none" ? null : number("effort", bpm / 190)} />
  </StrictMode>,
);

let [pictures, since] = [0, performance.now()];
const count = () => {
  pictures++;
  const now = performance.now();
  if (now - since > 2000) {
    document.getElementById("fps")!.textContent = `${((pictures * 1000) / (now - since)).toFixed(0)} pictures a second`;
    [pictures, since] = [0, now];
  }
  requestAnimationFrame(count);
};
count();
