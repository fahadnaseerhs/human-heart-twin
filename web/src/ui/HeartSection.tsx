// The first thing on the page: this patient's heart, cut open and beating, with its blood moving.
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { Patient } from "../data/types";
import type { HeartHandle } from "../heart/engine";
import type { Snapshot } from "../sim/types";
import { useStore } from "../state/store";
import { Catch } from "./Catch";
import WallMap from "./doctor/WallMap";
import { forHeart, heartLabel, heartNotes } from "./drawing";
import { DrawingNotes } from "./DrawingNotes";
import { heartNumbers } from "./reading";
import { useHeart } from "./useHeart";
import { useOnScreen } from "./useOnScreen";
import { Vitals } from "./Vitals";

// Asked for at once, while the patient list is still being read.
const heartModule = import("../heart/HeartView");
const HeartView = lazy(() => heartModule.then((m) => ({ default: m.HeartView })));

export function HeartSection({ patient, snapshot }: { patient: Patient; snapshot: Snapshot }) {
  const box = useRef<HTMLDivElement>(null);
  const onScreen = useOnScreen(box);
  const [handle, setHandle] = useState<HeartHandle | null>(null);
  const [inside, setInside] = useState(true);
  const [moving, setMoving] = useState(false);
  const [area, setArea] = useState(0);
  const setMode = useStore((s) => s.setMode);
  const attacked = snapshot.mode === "attack" || snapshot.mode === "worst";
  const { heart, rhythm, error } = useHeart(true, patient, attacked);
  const weak = !!patient.card.flags.LOW_THICKENING?.length;
  const thick = !attacked && !!patient.card.flags.HYPERTROPHY?.length;
  const shown = heart !== null && handle !== null && !error;

  // A new patient's heart opens by itself. The same patient's heart attack keeps the reader's place.
  const opened = useRef<string | null>(null);
  const ready = () => {
    if (opened.current === patient.id) return;
    opened.current = patient.id;
    handle?.goInside();
  };
  const look = (into: boolean) => {
    setInside(into);
    if (into) handle?.goInside();
    else handle?.goHome();
  };
  const beatOn = (on: boolean) => {
    handle?.allowMotion(on);
    setMoving(on);
  };
  useEffect(() => () => handle?.pick(0), [handle]);

  // Read about twice a second, with the page's numbers.
  const state = shown ? handle.state : undefined;
  const canBeat = snapshot.patient !== null || snapshot.resting !== null;

  return (
    <div className="heart-grid" data-heart={state?.heart ?? ""} data-motion={state?.motion ?? ""}>
      <div className="heart-box" ref={box}>
        <Catch instead={<p className="stage-words">The heart could not be drawn in this browser.</p>}>
          <Suspense fallback={null}>
            <HeartView heart={heart} rhythm={rhythm} area={area} visible={onScreen && heart !== null} pageScrolls
              snapshot={() => { const s = useStore.getState().read(); return s && forHeart(s); }}
              onReady={ready} onHandle={setHandle} />
          </Suspense>
        </Catch>
        {error && <p className="stage-words" role="alert">{error}</p>}
        {!heart && !error && <p className="stage-words">Reading the heart…</p>}
      </div>

      <div className="heart-words">
        <h2>{heartLabel(snapshot) ?? "This patient's heart"}</h2>
        <p className="moment">{attacked ? "A what-if: the front artery is shut and part of the wall gets no blood." : "Blood fills the lower chambers, then they squeeze it out to the body and the lungs."}</p>
        <div className="choice" role="group" aria-label="What to show">
          <button type="button" aria-pressed={!attacked} onClick={() => setMode("rest")}>At rest</button>
          <button type="button" aria-pressed={attacked} onClick={() => setMode("attack")}>Heart attack</button>
        </div>
        {(weak || thick) && (
          <ul className="colours">
            {weak && <li><i className="weak" />Purple wall: thickens too little{attacked && ", before the attack"}</li>}
            {thick && <li><i className="thick" />Yellow wall: too thick</li>}
          </ul>
        )}
        {state?.shape.note && <p className="detail">{state.shape.note}</p>}
        {snapshot.mode !== "worst" && <Vitals values={heartNumbers(snapshot, patient.card)} />}
      </div>

      <div className="heart-tools">
        {shown && (
          <div className="stage-buttons">
            <button type="button" className="quiet" onClick={() => look(!inside)}>{inside ? "See the outside" : "See the blood inside"}</button>
            <button type="button" className="quiet" onClick={() => handle.zoomBy(0.8)}>Zoom in</button>
            <button type="button" className="quiet" onClick={() => handle.zoomBy(1.25)}>Zoom out</button>
            <button type="button" className="quiet" onClick={() => look(true)}>Back to start</button>
            {canBeat && state?.heldStill && <button type="button" className="quiet" onClick={() => beatOn(true)}>Show the beat</button>}
            {moving && !state?.heldStill && <button type="button" className="quiet" onClick={() => beatOn(false)}>Hold still</button>}
          </div>
        )}
        <p className="detail">Drag to turn the heart.</p>
      </div>

      <div className="heart-more">
        <details className="fold" onToggle={(e) => { if (!e.currentTarget.open) setArea(0); }}>
          <summary>Areas of the heart wall</summary>
          <div className="dd dd-inline">
            <WallMap key={patient.id} card={patient.card} attackAreas={patient.story.attack.areas} attacked={attacked} onPickArea={setArea} />
          </div>
        </details>
        <DrawingNotes notes={state ? heartNotes(state) : []} />
      </div>
    </div>
  );
}
