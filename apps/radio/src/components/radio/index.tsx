import { useSelector } from "@tanstack/react-store";
import { useEffect } from "react";

import { LoadFailed } from "@/components/lazy-recovery";
import { useEnabledRadios } from "@/lib/hooks/use-radios";
import { usePlayerModeState } from "@/lib/hooks/use-settings";
import {
  followSavedMode,
  modeLabels,
  modeWishStore,
  retryMode,
} from "@/lib/mode-lifecycle-boot";
import { useModeTransitionSnapshot } from "@/lib/use-mode-transition-snapshot";

import { RadioLoadingSkeleton } from "./radio-loading-skeleton";
import { modeScreensStore } from "./radio-mode-loader";

export function Radios() {
  const radiosQuery = useEnabledRadios();
  const { mode, isReady, hasSettings } = usePlayerModeState();
  const transition = useModeTransitionSnapshot();
  const wish = useSelector(modeWishStore);
  const shownMode =
    transition.currentMode ?? transition.requestedMode ?? wish.mode ?? mode;
  const screens = useSelector(modeScreensStore);
  const Screen = screens[shownMode];

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the player, which starts the mode that is saved, after its screen is drawn
  useEffect(() => {
    if (!hasSettings) {
      return;
    }
    const turn = setTimeout(() => void followSavedMode(mode), 0);
    return () => clearTimeout(turn);
  }, [mode, hasSettings]);

  if (!(radiosQuery.isReady && isReady)) {
    return <RadioLoadingSkeleton mode={mode} phase="database" />;
  }

  if (wish.failure && !wish.isPending) {
    return (
      <LoadFailed
        hint={wish.failure.hint}
        label={modeLabels[shownMode]}
        onRetry={() => void retryMode()}
        retried={wish.failure.tries > 1}
      />
    );
  }

  if (transition.error && transition.currentMode === null) {
    return (
      <p className="text-muted-foreground p-4 text-center text-sm">
        Choose another playback mode to keep listening.
      </p>
    );
  }

  return Screen ? (
    <Screen radios={radiosQuery.data ?? []} />
  ) : (
    <RadioLoadingSkeleton mode={shownMode} phase="mode" />
  );
}
