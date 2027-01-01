import { Button, cn } from "@avoid.quest/ui";
import { XIcon } from "lucide-react";

import { VolumeControl } from "@/components/audio/volume-control";
import { laneChannelId } from "@/lib/node-graph/compile";
import { snapshotNodeGraph } from "@/lib/node-graph/node-store";
import { getNodePlayback } from "@/lib/node-playback";
import { usePlaybackChannelRuntimeView } from "@/lib/stores/playback-runtime-store";

import { SourcePlayButton } from "../source-play-button";
import { INTERACTIVE, keepControlKeys } from "./module-frame";

export const SOURCE_NODE_FRAME =
  "w-60 rounded-md border bg-card text-card-foreground";

export function EmptySourceFrame({
  title,
  embedded = false,
  removeLabel,
  selected = false,
  className,
  onRemove,
  children,
}: {
  title: string;
  embedded?: boolean;
  removeLabel: string;
  selected?: boolean;
  className?: string;
  onRemove?: () => void;
  children: React.ReactNode;
}) {
  if (embedded) {
    return <div className="min-w-0">{children}</div>;
  }
  return (
    <div
      className={cn(
        SOURCE_NODE_FRAME,
        "border-dashed",
        selected ? "border-ring" : "border-border",
        className
      )}
    >
      <div className="flex h-8 items-center justify-between pr-1 pl-3">
        <span className="text-muted-foreground text-xs font-medium">
          {title}
        </span>
        {onRemove ? (
          <div
            className={cn("flex", INTERACTIVE)}
            onKeyDown={keepControlKeys}
            role="presentation"
          >
            <Button
              aria-label={removeLabel}
              onClick={onRemove}
              size="icon-sm"
              tone="muted"
              variant="ghost"
            >
              <XIcon className="size-3.5" />
            </Button>
          </div>
        ) : null}
      </div>
      <div
        className={cn("nopan px-2 pb-2", INTERACTIVE)}
        onKeyDown={keepControlKeys}
        role="presentation"
      >
        {children}
      </div>
    </div>
  );
}

export type SourceTransportProps = {
  target: string;
  isPlaying: boolean;
  isLoading: boolean;
  volume: number;
  muted: boolean;
  onTogglePlayPause: () => void;
  onVolumeChange: (volume: number) => void;
  onVolumeCommit?: () => void;
  onToggleMute: () => void;
  strip?: React.ReactNode;
};

export function SourceTransport({
  target,
  isPlaying,
  isLoading,
  volume,
  muted,
  onTogglePlayPause,
  onVolumeChange,
  onVolumeCommit,
  onToggleMute,
  strip,
}: SourceTransportProps) {
  return (
    <div
      className={cn(
        "border-border-subtle flex flex-col gap-1 border-t px-3 py-1.5",
        INTERACTIVE
      )}
      onKeyDown={keepControlKeys}
      role="presentation"
    >
      <div className="flex items-center gap-2">
        <SourcePlayButton
          className="size-7 shrink-0"
          iconClassName="size-3.5"
          isLoading={isLoading}
          isPlaying={isPlaying}
          label={target}
          onClick={onTogglePlayPause}
          size="sm"
        />
        <VolumeControl
          className="flex-1"
          isMuted={muted || volume === 0}
          onToggleMute={onToggleMute}
          onVolumeChange={onVolumeChange}
          onVolumeCommit={onVolumeCommit}
          target={target}
          volume={volume}
        />
      </div>
      {strip}
    </div>
  );
}

export function useSourceLane(nodeId: string) {
  const playback = getNodePlayback();
  const runtime = usePlaybackChannelRuntimeView(laneChannelId(nodeId));
  const isPlaying = runtime?.isPlaying ?? false;
  return {
    error: runtime?.error?.message ?? null,
    isLoading: runtime?.isLoading ?? false,
    isPlaying,
    onToggleMute: () => {
      playback.toggleMute(nodeId);
      snapshotNodeGraph();
    },
    onTogglePlayPause: () => {
      void playback.setPlaying(nodeId, !isPlaying);
    },
    onVolumeChange: (volume: number) => playback.setVolume(nodeId, volume),
    onVolumeCommit: () => snapshotNodeGraph(),
    playback,
  };
}
