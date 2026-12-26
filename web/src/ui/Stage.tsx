// The living thing in the middle: the body, and the heart when you zoom past it. Both read the session for every picture,
// so nothing in here has a clock of its own. The numbers of the page stay where they are.
import { lazy, Suspense, useEffect, useEffectEvent, useRef, useState, type KeyboardEvent } from "react";
import { DRAWING_NOTES } from "../body/gait";
import type { Patient } from "../data/types";
import type { HeartHandle } from "../heart/engine";
import type { Snapshot } from "../sim/types";
import { useStore } from "../state/store";
import { Catch } from "./Catch";
import { bodyLabel, forBody, forHeart, heartLabel, heartNotes } from "./drawing";
import { DrawingNotes } from "./DrawingNotes";
import { useHeart } from "./useHeart";

// Fetch the body code while the patient list is being read.
const bodyModule = import("../body/Body");
const Body = lazy(() => bodyModule.then((m) => ({ default: m.Body })));
const HeartView = lazy(() => import("../heart/HeartView").then((m) => ({ default: m.HeartView })));

/** Also the length of the fade in styles.css. */
export const FADE_MS = 600;
/** How much nearer the body comes before it gives way to the heart. */
const PAST_BODY = 1.9;
const INSIDE_BODY = 2.6;

export type View = "body" | "heart";

/** True while `on`, and until its fade has ended. */
function useFading(on: boolean) {
  const [late, setLate] = useState(on);
  useEffect(() => {
    const id = setTimeout(() => setLate(on), on ? 0 : FADE_MS);
    return () => clearTimeout(id);
  }, [on]);
  return on || late;
}

interface StageProps {
  bodyDrawn: boolean;
  onDrawn(): void;
  patient: Patient;
  snapshot: Snapshot;
  effort: number | null;
  /** Wall area picked in the doctor's panel, 1 to 16; 0 for none. */
  area: number;
  view: View;
  onView(view: View): void;
}

export function Stage({ bodyDrawn, onDrawn, patient, snapshot, effort, area, view, onView }: StageProps) {
  const box = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(1);
  const [handle, setHandle] = useState<HeartHandle | null>(null);
  const [moving, setMoving] = useState(false);
  const inHeart = view === "heart";
  const bodyShown = useFading(!inHeart), heartShown = useFading(inHeart);
  // Start the heavier, hidden renderer after the first body frame, or immediately on an explicit zoom.
  const prepareHeart = bodyDrawn || heartShown;
  const { heart, rhythm, error } = useHeart(prepareHeart, patient, snapshot.mode === "attack" || snapshot.mode === "worst");

  // When the keyboard was on the thing that fades away, it moves to the one that comes.
  const follow = useRef(false);
  const change = (to: View) => {
    follow.current = !!box.current?.querySelector(".layer:not(.away)")?.contains(document.activeElement);
    onView(to);
  };
  useEffect(() => {
    if (follow.current) box.current?.querySelector<HTMLElement>(view === "heart" ? ".heart-view" : ".layer:not(.away)")?.focus();
    follow.current = false;
  }, [view]);
  const enter = () => {
    handle?.goHome();
    setNear(1);
    change("heart");
  };
  const zoomBody = (factor: number) => {
    const next = Math.max(1, near * factor);
    if (next > PAST_BODY) enter();
    else setNear(next);
  };
  const zoom = useEffectEvent((factor: number, e: Event) => {
    if (inHeart || (factor < 1 && near === 1)) return; // the page may scroll
    e.preventDefault();
    zoomBody(factor);
  });
  useEffect(() => {
    const el = box.current!, listeners = new AbortController(), { signal } = listeners;
    el.addEventListener("wheel", (e) => {
      const d = e.deltaMode ? e.deltaY * 30 : e.deltaY;
      zoom(Math.exp(-Math.min(Math.max(d, -240), 240) * 0.0017), e);
    }, { passive: false, signal });
    let pinch = 0;
    el.addEventListener("touchmove", (e) => {
      const [a, b] = e.touches;
      if (!a || !b) return;
      const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      if (pinch) zoom(d / pinch, e);
      pinch = d;
    }, { passive: false, signal });
    el.addEventListener("touchend", () => { pinch = 0; }, { signal });
    return () => listeners.abort();
  }, []);
  const keys = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "+" || e.key === "=") zoomBody(1.25);
    else if (e.key === "-") zoomBody(0.8);
  };

  // Read about twice a second, with the page's numbers.
  const state = inHeart && !error ? handle?.state : undefined;
  const canBeat = snapshot.patient !== null || snapshot.resting !== null;
  const beatOn = (on: boolean) => {
    handle?.allowMotion(on);
    setMoving(on);
  };
  const label = inHeart ? heartLabel(snapshot) : bodyLabel(snapshot);

  return (
    <div className="stage" ref={box} data-body={bodyDrawn ? "ready" : "loading"} data-view={view} data-heart={state?.heart ?? ""} data-motion={state?.motion ?? ""}>
      <div className="drawing">
        <div className={inHeart ? "layer away" : "layer"} inert={inHeart} tabIndex={0} role="group" onKeyDown={keys}
          aria-label="Body in 3D. Plus zooms in, past the body, to the heart."
          style={{ transform: `scale(${inHeart ? INSIDE_BODY : near})` }}>
          <Catch instead={<p className="stage-words">The body could not be drawn in this browser.</p>}>
            {!bodyDrawn && <p className="stage-words">Reading the body…</p>}
            <Suspense fallback={null}>
              <Body onDrawn={onDrawn} effort={effort} visible={bodyShown}
                snapshot={() => { const s = useStore.getState(); return forBody(s.read()!, s.panel!.healthyKmh); }} />
            </Suspense>
          </Catch>
        </div>
        <div className={inHeart && !error ? "layer" : "layer away"} inert={!inHeart}>
          <Catch instead={<p className="stage-words">The heart could not be drawn in this browser.</p>}>
            <Suspense fallback={null}>
              {prepareHeart && <HeartView heart={heart} rhythm={rhythm} area={area} visible={heartShown && heart !== null}
                snapshot={() => { const s = useStore.getState().read(); return s && forHeart(s); }}
                onZoomedOut={() => change("body")} onHandle={setHandle} />}
            </Suspense>
          </Catch>
        </div>
        {inHeart && error && <p className="stage-words" role="alert">{error}</p>}
        {inHeart && !heart && !error && <p className="stage-words">Reading the heart…</p>}
      </div>
      {label && <p className="stage-label" data-testid="stage-label">{label}</p>}
      <div className="stage-foot">
        {state?.shape.note && <p className="detail">{state.shape.note}</p>}
        <div className="stage-buttons">
          {/* One button, so that it keeps the focus when the view changes. */}
          <button type="button" className="quiet" onClick={() => (inHeart ? change("body") : enter())}>{inHeart ? "Whole body" : "Go to the heart"}</button>
          {inHeart && heart && handle && !error && (
            <>
              <button type="button" className="quiet" onClick={() => handle?.zoomBy(0.8)}>Zoom in</button>
              <button type="button" className="quiet" onClick={() => handle?.zoomBy(1.25)}>Zoom out</button>
              <button type="button" className="quiet" onClick={() => handle?.goHome()}>Back to start</button>
              {canBeat && state?.heldStill && <button type="button" className="quiet" onClick={() => beatOn(true)}>Show the beat</button>}
              {moving && !state?.heldStill && <button type="button" className="quiet" onClick={() => beatOn(false)}>Hold still</button>}
            </>
          )}
          <DrawingNotes key={view} notes={inHeart ? (state ? heartNotes(state) : []) : DRAWING_NOTES} />
        </div>
      </div>
    </div>
  );
}
