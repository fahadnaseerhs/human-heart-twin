// The patient's own MRI (one slice, all pictures of the beat) with the AI's outline drawn over it.
import { useEffect, useRef, useState } from "react";
import { LoadError } from "../../data/load";
import { loadCine, type Cine } from "./files";

/** The scan does not record its heart rate; this is the resting rate the old page assumed. */
export const SCAN_BPM = 67;
const SCALE = 3;
/** Each part has its own colour and its own kind of line, so colour is not the only sign. */
const PARTS = [
  { key: "LV", colour: "#ff596e", dash: [], name: "left ventricle (LV), solid line" },
  { key: "MYO", colour: "#ffc27e", dash: [1, 1], name: "heart muscle (myocardium), dotted line" },
  { key: "RV", colour: "#61baff", dash: [3, 1.5], name: "right ventricle (RV), dashed line" },
] as const;

export default function Scan({ patientId, frames }: { patientId: string; frames: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [cine, setCine] = useState<Cine | null>(null);
  const [problems, setProblems] = useState<{ scan?: string; outline?: string }>({});
  const [frame, setFrame] = useState(0);
  const [outline, setOutline] = useState(true);
  const [playing, setPlaying] = useState(() => !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

  useEffect(() => {
    const abort = new AbortController();
    const picture = new Image();
    picture.onload = () => {
      if (abort.signal.aborted) return;
      if (picture.height % frames === 0) setImage(picture);
      else setProblems((p) => ({ ...p, scan: "The scan picture does not match the result file." }));
    };
    picture.onerror = () => {
      if (!abort.signal.aborted) setProblems((p) => ({ ...p, scan: "The scan picture could not be read." }));
    };
    picture.src = `${import.meta.env.BASE_URL}bundles/${patientId}/cine.png`;
    loadCine(patientId, frames, abort.signal).then(setCine, (error: unknown) => {
      if (abort.signal.aborted) return;
      if (!(error instanceof LoadError)) console.error(error);
      setProblems((p) => ({ ...p, outline: error instanceof LoadError ? error.message : "The outline could not be read." }));
    });
    return () => abort.abort();
  }, [patientId, frames]);

  useEffect(() => {
    if (!playing || !image) return;
    const timer = setInterval(() => setFrame((f) => (f + 1) % frames), 60_000 / SCAN_BPM / frames);
    return () => clearInterval(timer);
  }, [playing, image, frames]);

  useEffect(() => {
    const c = canvas.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx || !image) return;
    const height = image.height / frames;
    c.width = image.width * SCALE;
    c.height = height * SCALE;
    ctx.scale(SCALE, SCALE);
    ctx.drawImage(image, 0, frame * height, image.width, height, 0, 0, image.width, height);
    c.dataset.frame = String(frame);
    if (!outline || !cine) return;
    ctx.translate(0.5, 0.5);
    ctx.lineWidth = 1;
    for (const { key, colour, dash } of PARTS) {
      ctx.strokeStyle = colour;
      ctx.setLineDash([...dash]);
      for (const line of cine.frames[frame]![key]) {
        ctx.beginPath();
        for (const [x, y] of line) ctx.lineTo(x, y);
        ctx.closePath();
        ctx.stroke();
      }
    }
  }, [image, cine, frame, outline, frames]);

  if (problems.scan) return <p role="alert">{problems.scan}</p>;
  return (
    <>
      <p>
        Magnetic resonance imaging (MRI) of this patient at rest: one cross-section
        {cine && ` (slice ${cine.slice})`}, {frames} pictures of one beat. Playback speed is assumed: {SCAN_BPM} beats a
        minute.
      </p>
      <canvas
        ref={canvas}
        className="dd-scan"
        data-testid="scan"
        role="img"
        aria-label={`MRI cross-section of the heart, picture ${frame + 1} of ${frames}`}
      />
      {!image && <p>Reading the scan…</p>}
      <div className="dd-controls">
        <button type="button" onClick={() => setPlaying(!playing)}>
          {playing ? "Pause" : "Play"}
        </button>
        <label>
          Picture {frame + 1} of {frames}
          <input
            type="range"
            min={0}
            max={frames - 1}
            value={frame}
            onChange={(e) => {
              setPlaying(false);
              setFrame(Number(e.target.value));
            }}
          />
        </label>
        <label>
          <input type="checkbox" checked={outline} disabled={!cine} onChange={(e) => setOutline(e.target.checked)} />
          Show the AI outline
        </label>
      </div>
      {problems.outline && <p role="alert">{problems.outline}</p>}
      <ul className="dd-key">
        {PARTS.map(({ key, colour, dash, name }) => (
          <li key={key}>
            <svg width="28" height="6" aria-hidden="true">
              <line x1="0" y1="3" x2="28" y2="3" stroke={colour} strokeWidth="2" strokeDasharray={dash.map((d) => d * 2).join(" ")} />
            </svg>
            {name}
          </li>
        ))}
      </ul>
    </>
  );
}
