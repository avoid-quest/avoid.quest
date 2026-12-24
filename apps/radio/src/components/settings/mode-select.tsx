// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers

import {
  cn,
  Skeleton,
  Spinner,
  ToggleGroup,
  ToggleGroupItem,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@avoid.quest/ui";
import { CableIcon, ListMusicIcon, SwordsIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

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
  const [spinnerMode, setSpinnerMode] = useState<string | null>(null);
  useEffect(() => {
    setSpinnerMode(null);
    if (!pendingMode) {
      return;
    }
    const timer = setTimeout(() => setSpinnerMode(pendingMode), 150);
    return () => clearTimeout(timer);
  }, [pendingMode]);

  const handleModeChange = async (values: string[]) => {
    const [value] = values;
    if (!value || isLocked) {
      return;
    }

    setRequestedMode(value);
    try {
      const { modeLifecycleRequests } =
        await import("@/lib/mode-lifecycle-requests");
      if (!settings) {
        await waitForSettings();
      }
      await modeLifecycleRequests.requestMode(value);
    } catch (error) {
      if (!(error instanceof DjWorkflowLoadError)) {
        toast.error("Couldn't switch mode");
      }
    } finally {
      setRequestedMode(null);
    }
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
        return (
          <Tooltip key={mode.value}>
            <ToggleGroupItem
              aria-busy={pendingMode === mode.value || undefined}
              aria-label={mode.label}
              className="min-w-0 flex-1 gap-1.5"
              disabled={isLocked}
              render={<TooltipTrigger />}
              value={mode.value}
            >
              {spinnerMode === mode.value && pendingMode === mode.value ? (
                <Spinner className="size-3.5" />
              ) : (
                <Icon className="size-3.5" />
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
