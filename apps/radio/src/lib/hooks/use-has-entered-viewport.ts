import { useEffect, useState } from "react";

export function useHasEnteredViewport<T extends Element>() {
  const [element, setElement] = useState<T | null>(null);
  const [isVisible, setIsVisible] = useState(false);
  const [hasEnteredViewport, setHasEnteredViewport] = useState(false);

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- how far somebody scrolled, which only the browser tells
  useEffect(() => {
    if (!element || typeof IntersectionObserver === "undefined") {
      return;
    }

    const observer = new IntersectionObserver((entries) => {
      const visible = entries.some((entry) => entry.isIntersecting);
      setIsVisible(visible);
      if (visible) {
        setHasEnteredViewport(true);
      }
    });

    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);

  // Where nobody can tell, all that is there counts as seen.
  const isUnwatched =
    element !== null && typeof IntersectionObserver === "undefined";
  return {
    elementRef: setElement,
    hasEnteredViewport: hasEnteredViewport || isUnwatched,
    isVisible: isVisible || isUnwatched,
  };
}
