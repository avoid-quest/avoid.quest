import { startTransition, useEffect, useState } from "react";

import type { ModeTransitionSnapshot } from "./mode-lifecycle-manager";
import { modeTransitionStore } from "./player/current";

export function useModeTransitionSnapshot(): ModeTransitionSnapshot {
  const [snapshot, setSnapshot] = useState(() => modeTransitionStore.state);

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- which mode runs, drawn as a transition, so that the next one's screen doesn't block the page
  useEffect(() => {
    const update = () =>
      startTransition(() => setSnapshot(modeTransitionStore.state));
    update();
    return modeTransitionStore.subscribe(update).unsubscribe;
  }, []);

  return snapshot;
}
