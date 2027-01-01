import { useEffect, useRef, useState } from "react";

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
      (entries) =>
        setVisible((before) => entries.at(-1)?.isIntersecting ?? before),
      { root: element.closest(".react-flow") }
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { ref, visible };
}
