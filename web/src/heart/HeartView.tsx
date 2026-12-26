// The heart canvas as a React part. The page gives it the files and the session's snapshot; it draws.
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { HeartData, RhythmData } from "../data/types";
import type { Snapshot } from "../sim/types";
import { createHeart, type HeartHandle } from "./engine";
import type { Pair } from "./eye";
import "./heart.css";

export interface HeartViewProps {
  /** The rest heart, or the attack heart while the mode is "attack" or "worst". Null while loading. */
  heart: HeartData | null;
  rhythm: RhythmData | null;
  snapshot: () => Snapshot | null;
  visible?: boolean;
  /** Wall area to light, 1 to 16; 0 for none. */
  area?: number;
  onReady?: (id: string) => void;
  onZoomedOut?: () => void;
  /** The view lies in a page that scrolls; fixed when it opens. */
  pageScrolls?: boolean;
  /** Hearts given the same pair turn and zoom together; fixed when it opens. */
  pair?: Pair;
  /** What this heart is, for a screen reader. */
  name?: string;
  /** Gives the page the handle for zoom buttons and `state`, and null when the view closes. */
  onHandle?: (handle: HeartHandle | null) => void;
}

export function HeartView({ heart, rhythm, snapshot, visible = true, area = 0, onReady, onZoomedOut, pageScrolls = false, pair, name = "Heart", onHandle }: HeartViewProps) {
  const box = useRef<HTMLDivElement>(null);
  const [handle, setHandle] = useState<HeartHandle | null>(null);
  const [error, setError] = useState("");
  const ready = useEffectEvent((id: string) => onReady?.(id));
  const zoomedOut = useEffectEvent(() => onZoomedOut?.());
  const give = useEffectEvent((h: HeartHandle | null) => onHandle?.(h));
  const read = useEffectEvent(() => snapshot());

  const [{ scrolls, together }] = useState({ scrolls: pageScrolls, together: pair });
  useEffect(() => {
    let made: HeartHandle;
    try {
      made = createHeart(box.current!, { onReady: (id) => ready(id), onZoomedOut: () => zoomedOut(), pageScrolls: scrolls, pair: together });
    } catch (e) {
      console.error(e);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- drawing can only be tried once the box exists
      setError("This browser could not start 3D drawing, so the heart cannot be shown.");
      return;
    }
    setHandle(made);
    give(made);
    return () => {
      give(null);
      setHandle(null);
      made.dispose();
    };
  }, [scrolls, together]);

  useEffect(() => {
    if (!heart || !handle) return;
    let problem = "";
    try {
      handle.show(heart);
    } catch (e) {
      console.error(e);
      problem = "This patient's heart file is damaged, so the heart cannot be shown.";
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a damaged file only shows when it is drawn
    setError(problem);
  }, [handle, heart]);
  useEffect(() => handle?.setRhythm(rhythm), [handle, rhythm]);
  useEffect(() => handle?.pick(area), [handle, area]);
  useEffect(() => {
    if (!handle) return;
    handle.setVisible(visible);
    if (!visible) return;
    let id = 0;
    const tick = () => {
      const s = read();
      if (s) handle.drive(s);
      id = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(id);
  }, [handle, visible]);

  return (
    <div ref={box} className="heart-view" tabIndex={0} role="group"
      aria-label={`${name} in 3D. Arrow keys turn it, plus and minus zoom, zero goes back to the start.`}>
      {error && <p role="alert" className="heart-error">{error}</p>}
    </div>
  );
}
