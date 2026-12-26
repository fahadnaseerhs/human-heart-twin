import { useEffect, useState, type RefObject } from "react";

/** False while the element is scrolled out of view, so that nothing is drawn where nobody can see it. */
export function useOnScreen(box: RefObject<HTMLElement | null>) {
  const [on, setOn] = useState(true);
  useEffect(() => {
    const watch = new IntersectionObserver((seen) => setOn(seen.at(-1)!.isIntersecting));
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, [box]);
  return on;
}
