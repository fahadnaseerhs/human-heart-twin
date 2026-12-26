// Switches for the parts that are not finished. A part that does not exist yet has a switch that cannot be turned on.
import { useEffect, useRef } from "react";
import { unfinished } from "./features";

interface SettingsProps {
  body: boolean;
  simulated: boolean;
  onBody(on: boolean): void;
  onClose(): void;
}

function Switch({ name, why, on, disabled, onChange }: { name: string; why: string; on: boolean; disabled?: boolean; onChange?(on: boolean): void }) {
  return (
    <label className="switch">
      <input type="checkbox" role="switch" checked={on} disabled={disabled} onChange={(e) => onChange?.(e.target.checked)} />
      <span><strong>{name}</strong><small>{why}</small></span>
    </label>
  );
}

export function Settings({ body, simulated, onBody, onClose }: SettingsProps) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), []);
  return (
    <div className="settings" role="dialog" aria-labelledby="settings-title" tabIndex={-1} ref={box}
      onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
      <div className="settings-head">
        <h2 id="settings-title">Settings</h2>
        <button type="button" className="quiet" onClick={onClose}>Close</button>
      </div>
      <p className="detail">Parts still being built. Each can be switched on when it is ready.</p>
      <Switch name="Body and exercise" why="Early preview. The body is a healthy person, not this patient." on={body} onChange={onBody} />
      {unfinished(simulated).map(({ name, why, ready }) => <Switch key={name} name={name} why={why} on={ready && body} disabled />)}
    </div>
  );
}
