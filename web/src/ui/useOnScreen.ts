import { useEffect, useState, type RefObject } from "react";

/** False while the element is scrolled out of view, so that nothing is drawn where nobody can see it. */
export function useOnScreen(box: RefObject<HTMLElement | null>, atFirst = true) {
  const [on, setOn] = useState(atFirst);
  useEffect(() => {
    const watch = new IntersectionObserver((seen) => setOn(seen.at(-1)!.isIntersecting));
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, [box]);
  return on;
}

/** True from the moment the element first comes within a screen of the window: time to read its files. */
export function useNear(box: RefObject<HTMLElement | null>) {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const watch = new IntersectionObserver((seen) => { if (seen.some((s) => s.isIntersecting)) setNear(true); }, { rootMargin: "50%" });
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, [box]);
  return near;
}
