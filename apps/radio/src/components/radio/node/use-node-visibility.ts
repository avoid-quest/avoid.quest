import { useEffect, useRef, useState } from "react";

/** Pause visual telemetry outside the canvas or the page, keeping nodes mounted. */
export function useNodeVisibility<T extends Element>() {
  const ref = useRef<T | null>(null);
  const [visible, setVisible] = useState(true);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the browser, which tells whether the node can be seen
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof IntersectionObserver === "undefined") {
      return;
    }
    const observer = new IntersectionObserver(
      // Out of sight and in again before the page got to ask comes as two entries: the last one is now.
      (entries) =>
        setVisible((before) => entries.at(-1)?.isIntersecting ?? before),
      { root: element.closest(".react-flow") }
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { ref, visible };
}
