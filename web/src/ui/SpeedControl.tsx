import { MAX_KMH } from "../state/store";

/** `kmh` is how fast the patient moves now, which in the worst case is not the speed that was chosen. */
export function SpeedControl({ kmh, disabled, onChange }: { kmh: number; disabled: boolean; onChange(kmh: number): void }) {
  const words = `${Math.round(kmh * 10) / 10} km/h`;
  return (
    <label className="speed">
      <input type="range" aria-label="Speed" min={0} max={MAX_KMH} step={0.5} value={kmh} disabled={disabled}
        aria-valuetext={words} onChange={(e) => onChange(Number(e.target.value))} />
      <output>{words}</output>
    </label>
  );
}
