// The arrays of the heart on screen, and the computed rhythm when there is one. Read after the page's own numbers.
import { useEffect, useEffectEvent, useState } from "react";
import { LoadError, loadHeart, loadRhythm } from "../data/load";
import type { HeartData, Patient, RhythmData } from "../data/types";

type Read<T> = { id: string; data: T | null; error: string };

function useFile<T>(id: string | null, read: (signal: AbortSignal) => Promise<T>): Read<T> | null {
  const [got, setGot] = useState<Read<T> | null>(null);
  const load = useEffectEvent(read);
  useEffect(() => {
    if (!id) return;
    const abort = new AbortController();
    load(abort.signal).then(
      (data) => { if (!abort.signal.aborted) setGot({ id, data, error: "" }); },
      (error: unknown) => {
        if (abort.signal.aborted) return;
        if (!(error instanceof LoadError)) console.error(error);
        setGot({ id, data: null, error: error instanceof LoadError ? error.message : "The heart could not be read." });
      },
    );
    return () => abort.abort();
  }, [id]);
  return got;
}

/** The healthy heart to compare with, once `enabled`; null when it is not there or cannot be used. */
export function useHealthyHeart(enabled: boolean, id: string) {
  const heart = useFile<HeartData>(enabled ? id : null, (signal) => loadHeart(id, "rest", signal));
  return heart?.data ?? null;
}

export function useHeart(enabled: boolean, { id, rhythm: info }: Pick<Patient, "id" | "rhythm">, attacked: boolean) {
  const which = attacked ? "attack" : "rest";
  const heart = useFile<HeartData>(enabled ? `${id} ${which}` : null, (signal) => loadHeart(id, which, signal));
  const rhythm = useFile<RhythmData>(enabled && info && attacked ? id : null, (signal) => loadRhythm(id, info!, signal));
  // The other heart of the same patient stays until the new one is read; it says itself that it is the other one.
  const own = heart?.id.startsWith(`${id} `) ? heart : null;
  return { heart: own?.data ?? null, error: own?.error ?? "", rhythm: rhythm?.id === id ? rhythm.data : null };
}
