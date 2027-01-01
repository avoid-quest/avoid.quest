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
import { useSelector } from "@tanstack/react-store";
import { CableIcon, ListMusicIcon, SwordsIcon } from "lucide-react";

import { preloadRadioMode } from "@/components/radio/radio-mode-loader";
import { useSettings } from "@/lib/hooks/use-settings";
import {
  chooseMode,
  isModeLocked,
  modeWishStore,
} from "@/lib/mode-lifecycle-boot";
import { isPlayerMode, normalizePlayerMode } from "@/lib/normalize-player-mode";
import { playerModes } from "@/lib/types";
import { useModeTransitionSnapshot } from "@/lib/use-mode-transition-snapshot";

const modeIcons = {
  dj: SwordsIcon,
  node: CableIcon,
  single: ListMusicIcon,
} as const;

const prefetchMode = (mode: string) => {
  preloadRadioMode(mode).catch(() => undefined);
};

export function ModeSelect({ className }: { className?: string }) {
  const { data: settings, isReady } = useSettings();
  const modeTransition = useModeTransitionSnapshot();
  const wish = useSelector(modeWishStore);
  const isLocked = isModeLocked(wish, modeTransition);
  const pendingMode = wish.isPending ? wish.mode : null;

  if (!isReady) {
    return <Skeleton className={cn("h-7 w-full max-w-xs", className)} />;
  }

  const activeMode =
    modeTransition.currentMode ??
    modeTransition.requestedMode ??
    (modeTransition.error ? "" : normalizePlayerMode(settings?.player.mode));

  return (
    <ToggleGroup
      aria-label="Playback mode"
      className={cn("w-full max-w-xs", className)}
      onValueChange={([value]: string[]) => {
        if (isPlayerMode(value)) {
          void chooseMode(value);
        }
      }}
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
              className="min-w-0 flex-1"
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
              <span className="text-2xs ml-0.5 hidden font-mono tracking-wider uppercase sm:block">
                {mode.label}
              </span>
            </ToggleGroupItem>
            <TooltipContent className="sm:hidden" side="bottom" sideOffset={6}>
              {mode.label}
            </TooltipContent>
          </Tooltip>
        );
      })}
    </ToggleGroup>
  );
}
