import { Suspense, useEffect, useState } from "react";

import { LazyBoundary, lazyWithRetry } from "@/components/lazy-recovery";
import type { Radio } from "@/lib/audio";
import { useEnabledRadios } from "@/lib/hooks/use-radios";
import { usePlayerModeState } from "@/lib/hooks/use-settings";
import {
  followSavedMode,
  modeLabels,
  startMode,
} from "@/lib/mode-lifecycle-boot";
import type { PlayerMode } from "@/lib/normalize-player-mode";
import { useModeTransitionSnapshot } from "@/lib/use-mode-transition-snapshot";

import { RadioLoadingSkeleton } from "./radio-loading-skeleton";
import { loadedModes, preloadRadioMode } from "./radio-mode-loader";

const radioModeComponents = {
  dj: lazyWithRetry(() => preloadRadioMode("dj")),
  node: lazyWithRetry(() => preloadRadioMode("node")),
  single: lazyWithRetry(() => preloadRadioMode("single")),
};

const afterDrawing = (start: () => Promise<void>) => {
  const turn = setTimeout(() => void start(), 0);
  return () => clearTimeout(turn);
};

function RadioMode({ mode, radios }: { mode: PlayerMode; radios: Radio[] }) {
  // oxlint-disable-next-line react/hook-use-state -- It's made once and never set.
  const [Component] = useState(
    () => loadedModes[mode] ?? radioModeComponents[mode]
  );

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the player of the mode whose screen is there now, also after Retry
  useEffect(() => afterDrawing(() => startMode(mode)), [mode]);

  return <Component radios={radios} />;
}

export function Radios() {
  const radiosQuery = useEnabledRadios();
  const { mode, isReady, hasSettings } = usePlayerModeState();
  const transition = useModeTransitionSnapshot();
  const runningMode =
    transition.currentMode ?? transition.requestedMode ?? mode;

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the player, which follows a mode that another tab or a backup has set
  useEffect(
    () => (hasSettings ? afterDrawing(() => followSavedMode(mode)) : undefined),
    [mode, hasSettings]
  );

  if (!(radiosQuery.isReady && isReady)) {
    return <RadioLoadingSkeleton mode={mode} phase="database" />;
  }

  if (transition.error && transition.currentMode === null) {
    return (
      <p className="text-muted-foreground p-4 text-center text-sm">
        Choose another playback mode to keep listening.
      </p>
    );
  }

  const enabledRadios = radiosQuery.data ?? [];

  return (
    <LazyBoundary key={runningMode} label={modeLabels[runningMode]}>
      <Suspense
        fallback={<RadioLoadingSkeleton mode={runningMode} phase="mode" />}
      >
        <RadioMode mode={runningMode} radios={enabledRadios} />
      </Suspense>
    </LazyBoundary>
  );
}
