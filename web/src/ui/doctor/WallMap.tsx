// The 16 areas of the left ventricle wall (the AHA 2002 map), joined to the heart on the page.
import { useRef, useState } from "react";
import type { Card } from "../../data/types";
import { place } from "./words";

type Wall = Pick<Card, "wall" | "flags">;

/** Areas on the inner wall between the chambers, hidden from outside. */
const INSIDE = new Set([2, 3, 8, 9, 14]);
/** The colours the drawn heart uses, with a letter so colour is not the only sign. */
const MARKS = {
  starved: { letter: "N", fill: "#3a2f52", words: "no blood" },
  weak: { letter: "W", fill: "#3d4478", words: "weak: thickens too little" },
  thick: { letter: "T", fill: "#6e4a14", words: "too thick" },
};

const markOf = (card: Wall, id: number, starved: number[]) =>
  starved.includes(id)
    ? MARKS.starved
    : card.flags.LOW_THICKENING?.includes(id)
      ? MARKS.weak
      : card.flags.HYPERTROPHY?.includes(id)
        ? MARKS.thick
        : null;

export function readout(card: Wall, id: number, starved: number[]) {
  const area = card.wall.find((a) => a.id === id);
  if (!area) return "Touch an area. It lights up on the heart.";
  const hurt = starved.includes(id);
  const movement =
    area.thickening === null
      ? "movement not measured"
      : area.thickening < 0
        ? `gets ${Math.round(-area.thickening)}% thinner in a beat`
        : `thickens ${Math.round(area.thickening)}% in a beat`;
  const compared = hurt
    ? ""
    : card.flags.LOW_THICKENING?.includes(id)
      ? " That is weaker than in healthy hearts."
      : card.flags.HYPERTROPHY?.includes(id)
        ? " That is thicker than in healthy hearts."
        : "";
  return (
    `Area ${id} (${typeof area.name === "string" ? place(area.name) : "place not recorded"}): ${area.mm.toFixed(1)} mm thick, ${hurt ? "now gets no blood and barely moves" : movement}.` +
    compared +
    (INSIDE.has(id) ? " It is inside the heart: zoom in to see it." : "")
  );
}

// Seen as in the MRI: front at the top, the wall between the chambers on the left.
const RINGS = [
  { ids: [1, 2, 3, 4, 5, 6], r0: 74, r1: 108, from: -60 },
  { ids: [7, 8, 9, 10, 11, 12], r0: 42, r1: 74, from: -60 },
  { ids: [13, 14, 15, 16], r0: 12, r1: 42, from: -45 },
];

const SEGMENTS = RINGS.flatMap(({ ids, r0, r1, from }) =>
  ids.map((id, i) => {
    const turn = 360 / ids.length;
    const a = ((from - (i + 1) * turn) * Math.PI) / 180;
    const b = a + (turn * Math.PI) / 180;
    const xy = (r: number, t: number) => `${(r * Math.cos(t)).toFixed(1)} ${(r * Math.sin(t)).toFixed(1)}`;
    const middle = (a + b) / 2, r = (r0 + r1) / 2;
    return {
      id,
      d: `M${xy(r1, a)}A${r1} ${r1} 0 0 1 ${xy(r1, b)}L${xy(r0, b)}A${r0} ${r0} 0 0 0 ${xy(r0, a)}Z`,
      x: r * Math.cos(middle),
      y: r * Math.sin(middle) + 3.5,
    };
  }),
);

interface Props {
  card: Wall;
  /** The areas the simulated heart attack starves. */
  attackAreas: number[];
  /** Whether the page is showing the heart attack or the worst case now. */
  attacked: boolean;
  onPickArea(area: number): void;
}

export default function WallMap({ card, attackAreas, attacked, onPickArea }: Props) {
  const [picked, setPicked] = useState(0);
  // A clicked area stays lit while the heart is turned; one reached by keyboard goes out when focus moves on.
  const clicked = useRef(false);
  const starved = attacked ? attackAreas : [];
  const pick = (id: number) => {
    setPicked(id);
    onPickArea(id);
  };
  const used = new Set(card.wall.map((a) => markOf(card, a.id, starved)).filter((m) => m !== null));
  return (
    <>
      <p>
        The wall of the left ventricle in 16 areas, in three rings: top outside, tip in the middle. Thickness is when
        the heart is full; thickening is how much the wall grows as it squeezes. Both are measured from the MRI, using
        the AI's outline.{attacked && " The areas with no blood are simulated."}
      </p>
      <svg
        className="dd-wall"
        viewBox="-112 -112 224 224"
        role="group"
        aria-label="16 wall areas"
        onPointerLeave={(e) => {
          // Scrolling to a keyboard-focused area can slide the map out from under a resting mouse.
          const keyboard = !clicked.current && e.currentTarget.contains(document.activeElement);
          if (e.pointerType === "mouse" && !keyboard) pick(0);
        }}
        onPointerDown={() => (clicked.current = true)}
        onKeyDown={() => (clicked.current = false)}
        onBlur={(e) => {
          if (!clicked.current && !e.currentTarget.contains(e.relatedTarget)) pick(0);
          if (!e.currentTarget.contains(e.relatedTarget)) clicked.current = false;
        }}
      >
        {SEGMENTS.map(({ id, d, x, y }) => {
          const mark = markOf(card, id, starved);
          return (
            <g key={id}>
              <path
                d={d}
                fill={mark?.fill ?? "#000"}
                className={id === picked ? "on" : undefined}
                tabIndex={0}
                role="button"
                aria-pressed={id === picked}
                aria-label={readout(card, id, starved)}
                onPointerMove={(e) => e.pointerType === "mouse" && id !== picked && pick(id)}
                onFocus={() => pick(id)}
                onClick={() => pick(id)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" && e.key !== " ") return;
                  e.preventDefault();
                  pick(id);
                }}
              />
              <text x={x.toFixed(1)} y={y.toFixed(1)} aria-hidden="true">
                {id}
                {mark ? ` ${mark.letter}` : ""}
              </text>
            </g>
          );
        })}
      </svg>
      {used.size > 0 && (
        <ul className="dd-key">
          {[...used].map((m) => (
            <li key={m.letter}>
              <span className="dd-swatch" style={{ background: m.fill }} />
              {m.letter}: {m.words}
            </li>
          ))}
        </ul>
      )}
      <p data-testid="wall-text" aria-live="polite">
        {readout(card, picked, starved)}
      </p>
    </>
  );
}
