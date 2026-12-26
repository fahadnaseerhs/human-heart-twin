// The buttons under a heart. Everything the mouse can do to it, for the keyboard and for touch.
import { useState } from "react";
import type { HeartHandle } from "../heart/engine";

interface HeartButtonsProps {
  /** One heart, or the two that move together. */
  hearts: (HeartHandle | null)[];
  /** The heart is, or is on its way to being, cut open. */
  inside: boolean;
  startInside?: boolean;
  onInside(inside: boolean): void;
}

export function HeartButtons({ hearts, inside, startInside = false, onInside }: HeartButtonsProps) {
  const [moving, setMoving] = useState(false);
  const all = (act: (h: HeartHandle) => void) => hearts.forEach((h) => h && act(h));
  const look = (into: boolean) => {
    onInside(into);
    all((h) => (into ? h.goInside() : h.goHome()));
  };
  const beat = (on: boolean) => {
    setMoving(on);
    all((h) => h.allowMotion(on));
  };
  const held = hearts.some((h) => h?.state.heldStill);
  return (
    <div className="stage-buttons">
      <button type="button" className="quiet" onClick={() => look(!inside)}>{inside ? "See the outside" : "See the blood inside"}</button>
      <button type="button" className="quiet" onClick={() => all((h) => h.zoomBy(0.8))}>Zoom in</button>
      <button type="button" className="quiet" onClick={() => all((h) => h.zoomBy(1.25))}>Zoom out</button>
      <button type="button" className="quiet" onClick={() => look(startInside)}>Back to start</button>
      {held && <button type="button" className="quiet" onClick={() => beat(true)}>Show the beat</button>}
      {moving && !held && <button type="button" className="quiet" onClick={() => beat(false)}>Hold still</button>}
    </div>
  );
}
