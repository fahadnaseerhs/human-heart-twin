import { MAX_KMH } from "../state/store";

export function SpeedControl({ kmh, disabled, onChange }: { kmh: number; disabled: boolean; onChange(kmh: number): void }) {
  return (
    <label className="speed">
      <input type="range" aria-label="Speed" min={0} max={MAX_KMH} step={0.5} value={kmh} disabled={disabled}
        aria-valuetext={`${kmh} km/h`} onChange={(e) => onChange(Number(e.target.value))} />
      <output>{kmh} km/h</output>
    </label>
  );
}
