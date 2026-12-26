// A what-if that is worked out while you watch: shut any of this heart's arteries, and the equations in sim/live.ts run on.
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import type { Patient } from "../data/types";
import type { HeartHandle } from "../heart/engine";
import type { Artery } from "../sim/live";
import { Catch } from "./Catch";
import { answerOf, Chances } from "./doctor/Chances";
import { disease, percent } from "./doctor/words";
import { HeartButtons } from "./HeartButtons";
import { HeartView, NO_DRAWING } from "./HeartSection";
import { LiveGraphs } from "./LiveGraphs";
import { useLiveRun, type Now } from "./liveRun";
import { restingBeat } from "./restingBeat";
import { SourceTag } from "./SourceTag";
import { useHeart } from "./useHeart";
import { useOnScreen } from "./useOnScreen";

const ARTERIES: [Artery, string][] = [
  ["main", "Left main artery"], ["front", "Front artery (LAD)"], ["side", "Side artery (LCX)"], ["right", "Right artery (RCA)"],
];
const OPEN: Record<Artery, boolean> = { main: false, front: false, side: false, right: false };
const FASTER = 5;
const HOUR = 3600;

const CALCULATED = "Calculated live in this browser, from the volumes measured on the MRI.";
const ROWS: { name: string; unit: string; kind: "simulated" | "assumed"; why: string; read: (n: Now) => string }[] = [
  { name: "Pumped out each beat", unit: "%", kind: "simulated", why: CALCULATED, read: (n) => n.beat.efPct.toFixed(0) },
  { name: "Blood pumped", unit: "litres a minute", kind: "simulated", why: CALCULATED, read: (n) => n.beat.litresMin.toFixed(1) },
  { name: "Blood pressure", unit: "mmHg", kind: "simulated", read: (n) => `${n.beat.upper.toFixed(0)}/${n.beat.lower.toFixed(0)}`,
    why: "Calculated live in this browser. It starts from 120/80, which is assumed: the scan has no blood pressure." },
  { name: "Pulse", unit: "a minute", kind: "simulated", read: (n) => n.beat.bpm.toFixed(0),
    why: "Calculated live from how the nerves answer to the blood pressure. The pulse at the start is assumed: the scan has none." },
  { name: "Pressure in the lung veins", unit: "mmHg", kind: "simulated", read: (n) => n.beat.lungMmhg.toFixed(0),
    why: "Calculated live. It starts from 10, a usual value that is assumed. When it is high, water seeps into the lungs." },
  { name: "Breathing", unit: "a minute", kind: "simulated", read: (n) => n.breathsMin.toFixed(0),
    why: "Calculated live: breathing answers to the oxygen in the blood, and fades as the brain is starved. The resting rate is assumed." },
  { name: "Oxygen in the blood", unit: "%", kind: "simulated", read: (n) => (n.saturation === null ? "not available" : n.saturation.toFixed(0)),
    why: "Calculated live from the air in the lungs and the blood passing them. With no blood moving there is nothing to read, as there would be nothing on a finger clip." },
  { name: "Muscle lost for good", unit: "%", kind: "simulated", read: (n) => (100 * n.dead).toFixed(0),
    why: "From how long the artery has been shut, on the timetable measured in animals: nothing in the first 20 minutes, 38% by 40 minutes, 57% by 3 hours, 85% by a day." },
];

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const length = (s: number) => (s < 90 ? `${Math.round(s)} seconds` : `${(s / 60).toFixed(1)} minutes`);

/** What is happening, in one or two sentences. */
function story(first: Now, now: Now) {
  if (now.stoppedFor !== null)
    return now.breathsMin >= 1
      ? `The heart has stopped ${length(now.stoppedFor)} ago. There is no pulse and no blood pressure; the last gasps go on for a few minutes.`
      : `The heart stopped ${length(now.stoppedFor)} ago. There are no vital signs: no pulse, no blood pressure, no breathing.`;
  if (!now.awake) return "Too little blood is reaching the brain. The person has lost consciousness; breathing is fading.";
  if (now.shutFor === null)
    return Math.round(first.beat.efPct) - Math.round(now.beat.efPct) > 1 ? "Blood is back. The wall starts to squeeze again." : "All arteries are open. The heart is at rest.";
  if (now.shock) return "The blood pressure is now too low to feed the organs. Doctors call this shock.";
  if (now.shutFor < 30) return "The wall without blood is losing its squeeze.";
  return now.beat.bpm - first.beat.bpm >= 1
    ? "The body has adapted: the pulse is faster and the vessels are tighter, so the pressure holds. The heart pumps less."
    : "The rest of the heart holds the pressure. The heart pumps a little less.";
}

interface AttackProps {
  patient: Patient;
  near: boolean;
  /** An artery is shut, so the page must say that this is a what-if. */
  onWhatIf(on: boolean): void;
}

export function AttackSection({ patient, near, onWhatIf }: AttackProps) {
  const area = useRef<HTMLDivElement>(null), box = useRef<HTMLDivElement>(null);
  const running = useOnScreen(area, false), onScreen = useOnScreen(box, false);
  const [handle, setHandle] = useState<HeartHandle | null>(null);
  const [inside, setInside] = useState(false);
  const [shut, setShut] = useState(OPEN);
  const [fast, setFast] = useState(false);
  const { heart, error } = useHeart(near, patient.id);
  const { run, error: broken } = useLiveRun(heart, patient);
  const [seen, setSeen] = useState<{ first: Now; now: Now } | null>(null);
  const drawings = useRef(new Set<() => void>());
  const listen = useCallback((draw: () => void) => {
    const all = drawings.current;
    all.add(draw);
    return () => void all.delete(draw);
  }, []);
  const rest = patient.story.work[0]!, { ai } = patient.story.attack, after = answerOf(ai), { card } = patient;
  const anyShut = Object.values(shut).some(Boolean);

  useEffect(() => {
    onWhatIf(anyShut);
    return () => onWhatIf(false);
  }, [anyShut, onWhatIf]);

  // The clock of the live heart: it goes on only while this part of the page is in view.
  useEffect(() => {
    if (!run || !running) return;
    const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    let id = 0, last = 0, told = -1e9, drew = -1e9, owed = 0;
    const tick = (ms: number) => {
      owed += last ? (Math.min(100, ms - last) / 1000) * (fast ? FASTER : 1) : 0;
      last = ms;
      run.run(owed);
      owed %= 0.01;
      if (ms - drew >= (calm ? 1000 : 30)) {
        drew = ms;
        drawings.current.forEach((draw) => draw());
      }
      if (ms - told >= 250) {
        told = ms;
        const now = run.now();
        setSeen((old) => ({ first: old?.first ?? now, now }));
      }
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [run, running, fast]);

  const turn = (artery: Artery) => {
    run!.turn(artery, !shut[artery]);
    setShut({ ...shut, [artery]: !shut[artery] });
  };
  const later = (seconds: number) => {
    run!.jump(seconds);
    setSeen((old) => (old ? { ...old, now: run!.now() } : old));
  };
  const again = () => {
    run!.restart();
    setShut(OPEN);
    setSeen(null);
  };
  const words = error || broken, note = anyShut ? handle?.state.shape.note : null;
  return (
    <div className="attack-grid" data-live={seen ? Math.floor(seen.now.t) : ""} data-state={seen?.now.stoppedFor != null ? "stopped" : seen?.now.shock ? "shock" : undefined} ref={area}>
      <div className="attack-words">
        <p className="lead">Shut an artery and watch. The wall it feeds stops squeezing, and the body fights to hold the blood pressure.</p>
        <div className="arteries" role="group" aria-label="Arteries of the heart">
          {ARTERIES.map(([key, name]) => {
            const starved = !shut[key] && shut.main && (key === "front" || key === "side");
            return (
              <button key={key} type="button" className="artery" aria-pressed={shut[key]} disabled={!run} onClick={() => turn(key)}>
                {name} <small>{shut[key] ? "Shut" : starved ? "Open, but no blood arrives" : "Open"}</small>
              </button>
            );
          })}
        </div>
        <div className="attack-clock">
          <button type="button" className="quiet" disabled={!run} onClick={again}>Start again</button>
          <button type="button" className="quiet" disabled={!run} aria-pressed={fast} onClick={() => setFast(!fast)}>{FASTER} times faster</button>
          <button type="button" className="quiet" disabled={!run || !anyShut} onClick={() => later(HOUR)}>Let an hour pass</button>
          {seen?.now.shutFor != null && <span>Time since it was shut: {clock(seen.now.shutFor)}</span>}
        </div>
        <p className="story" role="status">{seen ? story(seen.first, seen.now) : words ? "" : "Getting the live heart ready…"}</p>
        <table className="before-after">
          <thead><tr><td /><th scope="col">Before</th><th scope="col">Now</th><td /></tr></thead>
          <tbody>
            {ROWS.map(({ name, unit, kind, why, read }) => (
              <tr key={name}>
                <th scope="row">{name} <small>{unit}</small></th>
                <td>{seen && read(seen.first)}</td>
                <td>{seen && read(seen.now)}</td>
                <td><SourceTag kind={kind}>{why}</SourceTag></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="attack-heart">
        <div className="heart-box" ref={box}>
          <Catch instead={NO_DRAWING}>
            <Suspense fallback={null}>
              {near && <HeartView heart={heart} rhythm={null} visible={onScreen && heart !== null} pageScrolls name="Live heart"
                snapshot={() => run?.snapshot(rest) ?? restingBeat(rest, performance.now() / 1000)} onHandle={setHandle} />}
            </Suspense>
          </Catch>
          {words && <p className="stage-words" role="alert">{words}</p>}
          {near && !heart && !words && <p className="stage-words">Reading the heart…</p>}
        </div>
        {anyShut && <p>Dark wall: gets no blood.{card.flags.LOW_THICKENING?.length ? " Purple wall: was already weak." : ""}</p>}
        {note && <p className="detail">{note}</p>}
        {heart && handle && <HeartButtons hearts={[handle]} inside={inside} onInside={setInside} />}
        {run && <LiveGraphs run={run} listen={listen} />}
      </div>
      {shut.front && !shut.main && !shut.side && !shut.right && after && (
        <div className="attack-ai" data-testid="attack-answer" data-top={after}>
          <h3>What the AI would say then <SourceTag kind="simulated">Not live. Our AI's saved answer when it was given the attack numbers of our earlier model, in which only the front artery is shut.</SourceTag></h3>
          <div className="split">
            <div>
              <p className="lead">Before: {disease(card.top)}, {percent(card.probabilities[card.top]!)}.<br />After: {disease(after)}, {percent(ai[after]!)}.</p>
              <p className="detail">
                {after !== "MINF" && "It does not name the attack here. That is a weak point of our AI. "}
                It learned old heart attacks, not fresh ones, so this answer is only a test.
              </p>
            </div>
            <div className="dd dd-inline"><Chances odds={ai} name="Chance of each answer after the attack" /></div>
          </div>
        </div>
      )}
    </div>
  );
}
