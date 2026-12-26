// The side region behind "For doctors". The panel itself is read only when it is opened.
import { useEffect, useRef, useState, type ComponentType } from "react";
import { Catch } from "./Catch";

interface DrawerProps {
  patientId: string;
  showBodyCredit?: boolean;
  onPickArea(area: number): void;
  onClose(): void;
}
type Load = () => Promise<{ default: ComponentType<DrawerProps> }>;

const drawer: Load = () => import("./doctor/Drawer");
const FAILED = "The doctor's panel could not be opened. Close it and try again.";

export function DoctorSlot({ load = drawer, ...props }: DrawerProps & { load?: Load }) {
  const box = useRef<HTMLElement>(null);
  const [panel, setPanel] = useState<{ Drawer: ComponentType<DrawerProps> } | "failed" | null>(null);

  useEffect(() => box.current?.focus(), []);
  useEffect(() => {
    let gone = false;
    load().then(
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
      onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); props.onClose(); } }}>
      {panel === null ? <p>Opening…</p>
        : panel === "failed" ? say(FAILED)
        : <Catch key={props.patientId} instead={say(FAILED)}><panel.Drawer {...props} /></Catch>}
    </section>
  );
}
