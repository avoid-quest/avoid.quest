import { PlayPauseButton } from "@avoid.quest/ui";
import { Music2Icon } from "lucide-react";
import type { ReactNode } from "react";

import { VolumeControl } from "@/components/audio/volume-control";
import type { Radio } from "@/lib/audio";
import type { SongRecognition } from "@/lib/hooks/use-song-recognition";
import type { LiveStatus } from "@/lib/metadata/types";

import { EmptyHint } from "../empty-hint";
import { IdentifySongButton } from "../identify-song-button";
import { InlineError } from "../inline-error";
import { RadioNowPlaying } from "../radio-now-playing";

type SharedPanelProps = {
  radio: Radio | null;
  isPlaying: boolean;
  isLoading: boolean;
  isBuffering?: boolean;
  error: string | null;
  volume: number;
  isMuted: boolean;
  deviceVolume?: boolean;
  metadata?: LiveStatus | null;
  /** Shared by both layouts, so only one attempt runs at a time. */
  recognition?: SongRecognition | null;
  actions?: ReactNode;
  onPlayPause: () => void;
  onVolumeChange: (volume: number) => void;
  onMuteToggle: () => void;
};

export function NowPlayingPanel(props: SharedPanelProps) {
  return <PlayerPanel {...props} />;
}

export function MobileNowPlayingPanel({
  radio,
  ...playerProps
}: SharedPanelProps) {
  if (!radio) {
    return null;
  }

  return (
    <div className="border-border-subtle relative shrink-0 border-b px-4 py-4 sm:px-5 sm:py-5 lg:hidden [@media(max-height:600px)]:py-3 sm:[@media(max-height:600px)]:w-1/2 sm:[@media(max-height:600px)]:overflow-y-auto sm:[@media(max-height:600px)]:border-r sm:[@media(max-height:600px)]:border-b-0">
      <PlayerPanel {...playerProps} radio={radio} />
    </div>
  );
}

function PlayerPanel({
  radio,
  isPlaying,
  isLoading,
  isBuffering = false,
  error,
  volume,
  isMuted,
  deviceVolume,
  metadata,
  recognition,
  actions,
  onPlayPause,
  onVolumeChange,
  onMuteToggle,
}: SharedPanelProps) {
  if (!radio) {
    return (
      <EmptyHint className="py-24" icon={<Music2Icon />}>
        Nothing playing
      </EmptyHint>
    );
  }

  const transportTitle =
    isPlaying || isBuffering ? "Pause (Space)" : "Play (Space)";
  return (
    <div className="mx-auto flex w-full max-w-lg flex-col gap-4 sm:gap-5">
      <RadioNowPlaying
        isBuffering={isBuffering}
        isLoading={isLoading}
        metadata={metadata}
        radio={radio}
        variant="featured"
      />

      {error?.trim() ? <InlineError>{error}</InlineError> : null}

      <div className="border-border-subtle flex items-center gap-3 border-t pt-3 sm:gap-4 sm:pt-4">
        <PlayPauseButton
          allowCancelWhileLoading
          className="size-12 shrink-0"
          iconClassName="size-5"
          isLoading={isLoading}
          isPlaying={isPlaying || isBuffering}
          onClick={onPlayPause}
          size="sm"
          title={isLoading ? "Cancel connection (Space)" : transportTitle}
          variant={isPlaying && !isLoading ? "outline" : "default"}
        />
        <VolumeControl
          className="flex-1"
          deviceVolume={deviceVolume}
          isMuted={isMuted}
          onToggleMute={onMuteToggle}
          onVolumeChange={onVolumeChange}
          volume={volume}
        />
        {recognition ? (
          <IdentifySongButton className="shrink-0" recognition={recognition} />
        ) : null}
        {actions ? (
          <div className="shrink-0 lg:absolute lg:top-3 lg:right-3">
            {actions}
          </div>
        ) : null}
      </div>
    </div>
  );
}
