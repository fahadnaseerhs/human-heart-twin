// The black space in the middle. The body and the heart are joined here once both are ready; until then it stays empty.
// They read the store's `read()` for every picture, so nothing in here moves on its own.
import type { ComponentType } from "react";
import { useStore } from "../state/store";
import type { Snapshot } from "../sim/types";
import { DrawingNotes } from "./DrawingNotes";

/** Task 11. */
export type BodyView = ComponentType<{ snapshot: () => Snapshot; effort: number | null }>;
const Body: BodyView | null = null as BodyView | null;
/** DRAWING_NOTES from src/body/gait.ts go here with the body. */
const NOTES: readonly string[] = [];

/** `area` is the wall area picked in the doctor's panel; the heart (Task 12) lights it. */
export function Stage({ effort, area }: { effort: number | null; area: number }) {
  const open = useStore((s) => s.snapshot !== null);
  return (
    <div className="stage" data-area={area}>
      {open && Body && <Body snapshot={() => useStore.getState().read()!} effort={effort} />}
      <DrawingNotes notes={NOTES} />
    </div>
  );
}
