import { startTransition, useEffect, useState } from "react";

import { loadModeRequests } from "./mode-lifecycle-boot";
import type { ModeTransitionSnapshot } from "./mode-lifecycle-manager";

const INITIAL_SNAPSHOT: ModeTransitionSnapshot = {
  currentMode: null,
  error: null,
  phase: "inactive",
  requestedMode: null,
};

export function useModeTransitionSnapshot(): ModeTransitionSnapshot {
  const [snapshot, setSnapshot] = useState(INITIAL_SNAPSHOT);

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- which mode runs, as told by code that loads later
  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    // `startMode` needs the same code, and reports it when that doesn't load.
    void loadModeRequests().then((modeLifecycleRequests) => {
      if (cancelled) {
        return;
      }
      // As a transition, a mode whose code is there shows at once. Otherwise React first draws the
      // loading screen, and then keeps that for 300 ms.
      const update = () =>
        startTransition(() =>
          setSnapshot(modeLifecycleRequests.getTransitionSnapshot())
        );
      update();
      unsubscribe = modeLifecycleRequests.subscribeTransitionSnapshot(update);
    });
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, []);

  return snapshot;
}
