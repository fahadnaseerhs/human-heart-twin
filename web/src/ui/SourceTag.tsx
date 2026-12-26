// The one word under a number that says where it comes from. Opening it gives one sentence more.
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";

export type SourceKind = "measured" | "learned" | "simulated" | "assumed" | "none";

const WORDS: Record<SourceKind, [name: string, sentence: string]> = {
  measured: ["Measured", "Measured on this patient's MRI, taken at rest."],
  learned: ["Learned", "Learned from athletes' treadmill tests, not from this patient."],
  simulated: ["Simulated", "Computed by a heart and lung model fitted to this patient's MRI, not measured during exercise."],
  assumed: ["Assumed", "Nobody measured this for this patient, so the page uses a fixed value."],
  none: ["Why?", "There is no number to show."],
};
const EDGE = 12;

export function SourceTag({ kind, children }: { kind: SourceKind; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const box = useRef<HTMLSpanElement>(null);
  const note = useRef<HTMLSpanElement>(null);
  const [name, sentence] = WORDS[kind];

  useEffect(() => {
    if (!open) return;
    const elsewhere = (e: Event) => {
      if (!(e.target instanceof Node && box.current?.contains(e.target))) setOpen(false);
    };
    document.addEventListener("pointerdown", elsewhere);
    document.addEventListener("focusin", elsewhere);
    return () => {
      document.removeEventListener("pointerdown", elsewhere);
      document.removeEventListener("focusin", elsewhere);
    };
  }, [open]);

  // The sentence hangs under its tag, moved sideways or above when the window has no room there.
  useLayoutEffect(() => {
    const el = note.current;
    if (!open || !el) return;
    const tag = box.current!.getBoundingClientRect(), own = el.getBoundingClientRect();
    const left = Math.max(EDGE, Math.min(tag.left, document.documentElement.clientWidth - EDGE - own.width));
    el.style.left = `${left - tag.left}px`;
    if (tag.bottom + own.height + EDGE > window.innerHeight) el.classList.add("above");
  }, [open]);

  return (
    <span className="tag" ref={box} onKeyDown={(e) => {
      if (e.key !== "Escape" || !open) return;
      e.stopPropagation();
      setOpen(false);
    }}>
      <button type="button" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>{name}</button>
      {open && <span className="tag-note" id={id} role="status" ref={note}>{children ?? sentence}</span>}
    </span>
  );
}
