import { useEffect, useState } from "react";

/** Quicker than this, a wait isn't worth a movement: it would only flicker. */
const SLOW_MS = 300;

/** Whether a wait has lasted long enough to be shown. */
export function useIsSlow(isWaiting: boolean): boolean {
  const [isSlow, setIsSlow] = useState(false);
  useEffect(() => {
    if (!isWaiting) {
      return;
    }
    const timer = setTimeout(() => setIsSlow(true), SLOW_MS);
    return () => {
      clearTimeout(timer);
      setIsSlow(false);
    };
  }, [isWaiting]);
  return isWaiting && isSlow;
}
