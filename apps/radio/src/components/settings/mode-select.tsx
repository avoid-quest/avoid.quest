// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers

import {
  cn,
  LateSpinner,
  Skeleton,
  ToggleGroup,
  ToggleGroupItem,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@avoid.quest/ui";
import { CableIcon, ListMusicIcon, SwordsIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { preloadRadioMode } from "@/components/radio/radio-mode-loader";
import { waitForSettings } from "@/lib/collections/settings";
import { DjWorkflowLoadError } from "@/lib/dj-workflow-load-error";
import { useSettings } from "@/lib/hooks/use-settings";
import { normalizePlayerMode } from "@/lib/normalize-player-mode";
import { playerModes } from "@/lib/types";
import { useModeTransitionSnapshot } from "@/lib/use-mode-transition-snapshot";

const modeIcons = {
  dj: SwordsIcon,
  node: CableIcon,
  single: ListMusicIcon,
} as const;

const importModeRequests = () => import("@/lib/mode-lifecycle-requests");

/** Loads a mode's screen, from the touch on. Who draws it says when that fails. */
function prefetchMode(mode: string): Promise<unknown> {
  return preloadRadioMode(mode).catch(() => undefined);
}

export function ModeSelect({ className }: { className?: string }) {
  const { data: settings, isReady } = useSettings();
  const modeTransition = useModeTransitionSnapshot();
  const isTransitioning =
    modeTransition.phase === "activating" ||
    modeTransition.phase === "deactivating";

  const [requestedMode, setRequestedMode] = useState<string | null>(null);
  // While the page's first mode starts, another one can be chosen already.
  const isLocked =
    requestedMode !== null ||
    (isTransitioning && modeTransition.currentMode !== null);
  const pendingMode =
    requestedMode ?? (isTransitioning ? modeTransition.requestedMode : null);

  const handleModeChange = async (values: string[]) => {
    const [value] = values;
    if (!value || isLocked) {
      return;
    }

    setRequestedMode(value);
    try {
      const [{ modeLifecycleRequests }] = await Promise.all([
        importModeRequests(),
        // The mode before stays, and plays, until the next one can show.
        prefetchMode(value),
      ]);
      if (!settings) {
        await waitForSettings();
      }
      await modeLifecycleRequests.requestMode(value);
    } catch (error) {
      if (!(error instanceof DjWorkflowLoadError)) {
        toast.error("Couldn't switch mode");
      }
    }
    setRequestedMode(null);
  };

  if (!isReady) {
    return <Skeleton className={cn("h-7 w-full max-w-xs", className)} />;
  }

  const activeMode =
    modeTransition.currentMode ??
    // With no mode running, a mode that is starting is the selection,
    // even though the settings still name the one that failed.
    modeTransition.requestedMode ??
    (modeTransition.error ? "" : normalizePlayerMode(settings?.player.mode));

  return (
    <ToggleGroup
      aria-label="Playback mode"
      className={cn("w-full max-w-xs", className)}
      onValueChange={handleModeChange}
      size="sm"
      spacing={0}
      value={activeMode ? [activeMode] : []}
      variant="outline"
    >
      {playerModes.map((mode) => {
        const Icon = modeIcons[mode.value];
        const icon = <Icon className="size-3.5" />;
        return (
          <Tooltip key={mode.value}>
            <ToggleGroupItem
              aria-busy={pendingMode === mode.value || undefined}
              aria-label={mode.label}
              className="min-w-0 flex-1 gap-1.5"
              disabled={isLocked}
              onPointerDown={() => prefetchMode(mode.value)}
              render={<TooltipTrigger />}
              value={mode.value}
            >
              {pendingMode === mode.value ? (
                <LateSpinner className="size-3.5">{icon}</LateSpinner>
              ) : (
                icon
              )}
              <span className="text-2xs hidden font-mono tracking-wider uppercase sm:block">
                {mode.label}
              </span>
            </ToggleGroupItem>
            {/* Names the icon only while the label is hidden. */}
            <TooltipContent className="sm:hidden" side="bottom" sideOffset={6}>
              {mode.label}
            </TooltipContent>
          </Tooltip>
        );
      })}
    </ToggleGroup>
  );
}
