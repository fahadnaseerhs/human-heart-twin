// This heart: the patient's own beating heart beside a healthy one, at the same scale, turned together.
import { lazy, Suspense, useRef, useState } from "react";
import type { Patient } from "../data/types";
import type { HeartHandle } from "../heart/engine";
import type { Pair } from "../heart/eye";
import { Catch } from "./Catch";
import { Compare } from "./Compare";
import WallMap from "./doctor/WallMap";
import { disease, MEANING, percent } from "./doctor/words";
import { HeartButtons } from "./HeartButtons";
import { restingBeat } from "./restingBeat";
import { useHealthyHeart, useHeart } from "./useHeart";
import { useOnScreen } from "./useOnScreen";

// Asked for at once, while the patient list is still being read.
const heartModule = import("../heart/HeartView");
export const HeartView = lazy(() => heartModule.then((m) => ({ default: m.HeartView })));
export const NO_DRAWING = <p className="stage-words">The heart could not be drawn in this browser.</p>;

export function HeartSection({ patient, healthy }: { patient: Patient; healthy: Patient | null }) {
  const box = useRef<HTMLDivElement>(null);
  const onScreen = useOnScreen(box);
  const [pair] = useState<Pair>({ lead: null });
  const [own, setOwn] = useState<HeartHandle | null>(null);
  const [other, setOther] = useState<HeartHandle | null>(null);
  const [drawn, setDrawn] = useState<string | null>(null);
  const [inside, setInside] = useState(true);
  const [area, setArea] = useState(0);
  const { heart, error } = useHeart(true, patient, false);
  const { card } = patient;

  // The healthy heart waits until this patient's heart is on screen, so that the first picture comes soon.
  const compared = healthy !== null && healthy.id !== patient.id;
  const healthyHeart = useHealthyHeart(compared && drawn !== null, healthy?.id ?? "");
  const beside = compared && healthyHeart !== null;

  /** Each new heart opens at the start view, and so does the one beside it. */
  const ready = (id: string) => {
    if (id === patient.id) setDrawn(id);
    setInside(true);
    own?.goInside();
    other?.goInside();
  };

  const state = own?.state;
  const shown = heart !== null && own !== null && !error;
  const now = () => performance.now() / 1000;
  const weak = !!card.flags.LOW_THICKENING?.length, thick = !!card.flags.HYPERTROPHY?.length;

  return (
    <div className={beside ? "heart-grid two" : "heart-grid"} ref={box} data-heart={state?.heart ?? ""} data-motion={state?.motion ?? ""}
      data-near={state && Math.round(state.near)}
      data-turned={state?.turned?.map((x) => x.toFixed(2)).join(" ")} data-healthy-turned={beside ? other?.state.turned?.map((x) => x.toFixed(2)).join(" ") : undefined}>
      <div className="heart-words">
        <h2>{disease(card.doctors)}</h2>
        <p className="moment">{MEANING[card.doctors]}</p>
        <Compare card={card} healthy={healthy?.card ?? null} />
        <p>Our AI predicts: <a href="#diagnosis">{disease(card.top)}, {percent(card.probabilities[card.top]!)} chance</a></p>
        {(weak || thick) && (
          <ul className="colours">
            {weak && <li><i className="weak" />Purple wall: weak, thickens too little</li>}
            {thick && <li><i className="thick" />Yellow wall: too thick</li>}
          </ul>
        )}
      </div>

      <figure className="heart-own">
        <div className="heart-box">
          <Catch instead={NO_DRAWING}>
            <Suspense fallback={null}>
              <HeartView heart={heart} rhythm={null} area={area} visible={onScreen && heart !== null} pageScrolls pair={pair} name="This heart"
                snapshot={() => restingBeat(patient.story.work[0]!, now())} onReady={ready} onHandle={setOwn} />
            </Suspense>
          </Catch>
          {error && <p className="stage-words" role="alert">{error}</p>}
          {!heart && !error && <p className="stage-words">Reading the heart…</p>}
        </div>
        {beside && <figcaption>This heart</figcaption>}
      </figure>
      {beside && (
        <figure className="heart-other">
          <div className="heart-box">
            <Catch instead={NO_DRAWING}>
              <Suspense fallback={null}>
                <HeartView heart={healthyHeart} rhythm={null} visible={onScreen} pageScrolls pair={pair} name="Healthy heart"
                  snapshot={() => restingBeat(healthy.story.work[0]!, now())} onReady={ready} onHandle={setOther} />
              </Suspense>
            </Catch>
          </div>
          <figcaption>A healthy heart, same scale</figcaption>
        </figure>
      )}

      <div className="heart-tools">
        {shown && <HeartButtons hearts={[own, other]} inside={inside} startInside onInside={setInside} />}
        <p className="detail">Drag to turn. Shown at an assumed resting pulse of {Math.round(patient.story.work[0]!.bpm)}.</p>
      </div>

      <details className="fold heart-more" onToggle={(e) => { if (!e.currentTarget.open) setArea(0); }}>
        <summary>Touch an area of the wall to find it on the heart</summary>
        <div className="dd dd-inline">
          <WallMap key={patient.id} card={card} attackAreas={[]} attacked={false} onPickArea={setArea} />
        </div>
      </details>
    </div>
  );
}
