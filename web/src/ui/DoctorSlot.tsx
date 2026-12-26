// The side region behind "For doctors". The panel itself is read only when it is opened.
import { Component, useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";

interface DrawerProps {
  patientId: string;
  onPickArea(area: number): void;
  onClose(): void;
}
type Load = () => Promise<{ default: ComponentType<DrawerProps> }>;

// A glob, because the panel is built separately: it is found as soon as its file is there.
const [found] = Object.values(import.meta.glob<{ default: ComponentType<DrawerProps> }>("./doctor/Drawer.tsx"));

const FAILED = "The doctor's panel could not be opened. Close it and try again.";

class Catch extends Component<{ children: ReactNode; instead: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  override render = () => (this.state.failed ? this.props.instead : this.props.children);
}

export function DoctorSlot({ load = found, ...props }: DrawerProps & { load?: Load }) {
  const box = useRef<HTMLElement>(null);
  const [panel, setPanel] = useState<{ Drawer: ComponentType<DrawerProps> } | "failed" | null>(null);

  useEffect(() => box.current?.focus(), []);
  useEffect(() => {
    let gone = false;
    load?.().then(
      (m) => { if (!gone) setPanel({ Drawer: m.default }); },
      (error: unknown) => {
        console.error(error);
        if (!gone) setPanel("failed");
      },
    );
    return () => { gone = true; };
  }, [load]);

  const say = (words: string) => (
    <>
      <p>{words}</p>
      <button type="button" className="quiet" onClick={props.onClose}>Close</button>
    </>
  );
  return (
    <section className="doctor" aria-label="For doctors" tabIndex={-1} ref={box}
      onKeyDown={(e) => { if (e.key === "Escape") props.onClose(); }}>
      {!load ? say("The doctor's panel is not in this version yet.")
        : panel === null ? <p>Opening…</p>
        : panel === "failed" ? say(FAILED)
        : <Catch key={props.patientId} instead={say(FAILED)}><panel.Drawer {...props} /></Catch>}
    </section>
  );
}
