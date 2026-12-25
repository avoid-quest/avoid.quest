import { Music2Icon } from "lucide-react";
import type { ReactNode } from "react";

import { VolumeControl } from "@/components/audio/volume-control";
import type { Radio } from "@/lib/audio";
import { isLiveRadioSource } from "@/lib/audio/playback/radio-source-kind";
import { useTrackProgress } from "@/lib/hooks/use-track-progress";
import type { LiveStatus } from "@/lib/metadata/types";

import { EmptyHint } from "../empty-hint";
import { RadioNowPlaying } from "../radio-now-playing";
import { SeekableProgress } from "../seekable-progress";
import { SongLine } from "../song-line";
import { SourcePlayButton } from "../source-play-button";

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
  actions?: ReactNode;
  onPlayPause: () => void;
  onSeek: (position: number) => void;
  onVolumeChange: (volume: number) => void;
  onMuteToggle: () => void;
  /** The sound that plays, or waits to. */
  soundId: string | null;
};

/** Where a past show is, to go elsewhere in it. A live station has no such place. */
function ShowProgress({
  isLoading,
  isPlaying,
  onSeek,
  radio,
  soundId,
}: Pick<SharedPanelProps, "isLoading" | "isPlaying" | "onSeek" | "soundId"> & {
  radio: Radio;
}) {
  const { duration, position } = useTrackProgress(
    soundId,
    isPlaying,
    true,
    !isLoading
  );
  const metadata = radio.platformMetadata;
  const known = (metadata && "duration" in metadata && metadata.duration) || 0;
  const length = Number.isFinite(duration) && duration > 0 ? duration : known;
  return (
    <SeekableProgress
      disabled={length === 0}
      duration={length}
      onSeek={onSeek}
      position={position}
    />
  );
}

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
  actions,
  onPlayPause,
  onSeek,
  onVolumeChange,
  onMuteToggle,
  soundId,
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
      <div>
        <RadioNowPlaying
          error={error}
          isBuffering={isBuffering}
          isLoading={isLoading}
          metadata={metadata}
          radio={radio}
          variant="featured"
        />
        <SongLine className="mt-4" place="single" radio={radio} />
      </div>

      {isLiveRadioSource(radio) ? null : (
        <ShowProgress
          isLoading={isLoading}
          isPlaying={isPlaying}
          onSeek={onSeek}
          radio={radio}
          soundId={soundId}
        />
      )}

      <div className="border-border-subtle flex items-center gap-3 border-t pt-3 sm:gap-4 sm:pt-4">
        <SourcePlayButton
          className="size-12 shrink-0"
          iconClassName="size-5"
          isLoading={isLoading}
          isPlaying={isPlaying || isBuffering}
          onClick={onPlayPause}
          size="sm"
          title={isLoading ? "Stop (Space)" : transportTitle}
        />
        <VolumeControl
          className="flex-1"
          deviceVolume={deviceVolume}
          isMuted={isMuted}
          onToggleMute={onMuteToggle}
          onVolumeChange={onVolumeChange}
          volume={volume}
        />
        {actions ? (
          <div className="shrink-0 lg:absolute lg:top-3 lg:right-3">
            {actions}
          </div>
        ) : null}
      </div>
    </div>
  );
}
