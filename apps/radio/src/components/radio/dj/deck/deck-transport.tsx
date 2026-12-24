// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers
import { cn, AudioSlider as Slider, Toggle } from "@avoid.quest/ui";
import { ListMusicIcon, Music2Icon, Repeat1Icon } from "lucide-react";
import { useState } from "react";

import { RadioNowPlaying } from "@/components/radio/radio-now-playing";
import { SourcePlayButton } from "@/components/radio/source-play-button";
import { useTrackProgress } from "@/lib/hooks/use-track-progress";
import type { LiveStatus } from "@/lib/metadata/types";
import type { PlatformMetadata } from "@/lib/platform-types";

import { formatTime } from "../shared/format-utils";
import { useDeckContext } from "./deck-context";
import { DeckMenu } from "./deck-header";
import { DeckNextLine } from "./deck-next-line";
import { DeckSongLine } from "./deck-song-line";

function TransportArtwork({
  artworkUrl,
  isBuffering,
  isPlaying,
}: {
  artworkUrl: string | undefined;
  isBuffering: boolean;
  isPlaying: boolean;
}) {
  const [failedUrl, setFailedUrl] = useState<string>();
  return (
    <div className="border-border/70 bg-muted relative size-11 shrink-0 overflow-hidden rounded-sm border">
      <Music2Icon className="text-muted-foreground/40 absolute inset-0 m-auto size-4" />
      {artworkUrl && artworkUrl !== failedUrl ? (
        // biome-ignore lint/a11y/noNoninteractiveElementInteractions: onError leaves the note in its place
        <img
          alt=""
          className="relative h-full w-full object-cover"
          height={44}
          key={artworkUrl}
          onError={() => setFailedUrl(artworkUrl)}
          src={artworkUrl}
          width={44}
        />
      ) : null}
      {isBuffering && isPlaying ? (
        <div className="bg-muted-foreground/10 absolute inset-0 animate-pulse" />
      ) : null}
    </div>
  );
}

function TransportPlayButton({
  label,
  isPlaying,
  isLoading,
  isBuffering,
  onPlayPause,
}: {
  label: string;
  isPlaying: boolean;
  isLoading: boolean;
  isBuffering: boolean;
  onPlayPause: () => void;
}) {
  return (
    <span className="relative shrink-0 rounded-full">
      <SourcePlayButton
        className="size-9 rounded-full"
        iconClassName="size-3.5"
        inline
        isLoading={isLoading}
        isPlaying={isPlaying}
        label={label}
        onClick={onPlayPause}
        size="icon"
      />
      {isBuffering && isPlaying ? (
        <span className="ring-muted-foreground/40 pointer-events-none absolute inset-0 animate-pulse rounded-full ring-2" />
      ) : null}
    </span>
  );
}

const transportToggleClassName =
  "size-7 min-w-7 p-0 text-muted-foreground [@media(pointer:coarse)]:size-9";

function TransportToggles({
  autoplay,
  disabled,
  hasTracklist,
  isSeekable,
  repeat,
  setAutoplay,
  setRepeat,
}: {
  autoplay: boolean;
  disabled: boolean;
  hasTracklist: boolean;
  isSeekable: boolean;
  repeat: boolean;
  setAutoplay: (autoplay: boolean) => void;
  setRepeat: (repeat: boolean) => void;
}) {
  if (!(isSeekable || hasTracklist)) {
    return null;
  }

  return (
    <div className="flex shrink-0 items-center gap-0.5">
      {isSeekable ? (
        <Toggle
          aria-label="Repeat"
          className={transportToggleClassName}
          disabled={disabled}
          onPressedChange={setRepeat}
          pressed={repeat}
          size="sm"
          title="Repeat"
        >
          <Repeat1Icon className="size-3.5" />
        </Toggle>
      ) : null}
      {hasTracklist ? (
        <Toggle
          aria-label="Autoplay next track"
          className={transportToggleClassName}
          onPressedChange={setAutoplay}
          pressed={autoplay}
          size="sm"
          title="Autoplay next track"
        >
          <ListMusicIcon className="size-3.5" />
        </Toggle>
      ) : null}
    </div>
  );
}

/** How long the current track is, as its platform says before it is opened. */
function knownSeconds(
  metadata: PlatformMetadata | undefined,
  track: { duration?: number } | undefined
): number {
  if (track) {
    return track.duration ?? 0;
  }
  return (metadata && "duration" in metadata && metadata.duration) || 0;
}

export function DeckTransport({
  className,
  nowPlaying,
}: {
  className?: string;
  nowPlaying?: LiveStatus | null;
}) {
  const {
    radio,
    error,
    isArriving = false,
    isPlaying,
    isLoading,
    isBuffering,
    soundId,
    visible,
    repeat,
    autoplay,
    hasTracklist,
    tracks,
    currentTrackIndex,
    metadata,
    play,
    pause,
    setRepeat,
    setAutoplay,
    seek,
    deckId,
    reset,
  } = useDeckContext();

  const sampled = useTrackProgress(soundId, isPlaying, visible, !isLoading);
  const isMeasured = Number.isFinite(sampled.duration) && sampled.duration > 0;
  const seconds = knownSeconds(
    metadata,
    hasTracklist ? tracks?.[currentTrackIndex] : undefined
  );
  // The bar has its place before the track is opened, so Play moves nothing.
  const trackProgress =
    isMeasured || seconds === 0
      ? sampled
      : { duration: seconds, position: sampled.position };
  const isSeekable = isMeasured || seconds > 0;

  const handlePlayPause = isPlaying || isLoading || isArriving ? pause : play;
  const trouble = isLoading ? null : error?.trim();
  if (!radio) {
    return null;
  }

  const artworkUrl =
    metadata && "artwork" in metadata ? metadata.artwork : radio.logoUrl;
  const title =
    metadata && "name" in metadata ? metadata.name || radio.name : radio.name;
  const artist =
    metadata && "artist" in metadata
      ? metadata.artist?.replace(/ - Topic$/, "")
      : undefined;

  const isRadioSource =
    !metadata ||
    metadata.platform === "radiogarden" ||
    metadata.platform === "radio-browser" ||
    Boolean(nowPlaying);
  // Live time sits inside the card so starting playback doesn't shift the deck.
  const liveTime =
    isRadioSource && trackProgress && !Number.isFinite(trackProgress.duration)
      ? trackProgress.position
      : null;

  return (
    <div className={cn("flex w-full min-w-0 flex-col gap-1.5", className)}>
      <div>
        <div
          className={cn(
            "border-border-subtle bg-muted/30 flex w-full min-w-0 items-center gap-2.5 rounded-md border p-2 transition-colors",
            isRadioSource && isPlaying && !isLoading && "border-foreground/40"
          )}
        >
          {isRadioSource ? (
            <RadioNowPlaying
              className="flex-1"
              error={error}
              isLoading={isLoading}
              metadata={nowPlaying}
              radio={radio}
            />
          ) : (
            <TransportArtwork
              artworkUrl={artworkUrl}
              isBuffering={isBuffering}
              isPlaying={isPlaying}
            />
          )}

          <div className="flex shrink-0 flex-col-reverse items-center gap-1 lg:flex-row lg:gap-2.5">
            {isRadioSource ? (
              // It has its place before it runs, so that Play stays under the thumb.
              <span
                className={cn(
                  "text-muted-foreground text-2xs font-mono tabular-nums",
                  liveTime === null && "invisible"
                )}
              >
                {formatTime(liveTime ?? 0)}
              </span>
            ) : null}
            <TransportPlayButton
              isBuffering={isBuffering}
              isLoading={isLoading || isArriving}
              isPlaying={isPlaying}
              label={deckId === "deck-a" ? "deck A" : "deck B"}
              onPlayPause={handlePlayPause}
            />
          </div>

          {/* Repeat / Autoplay toggles */}
          <TransportToggles
            autoplay={autoplay}
            disabled={isArriving}
            hasTracklist={hasTracklist}
            isSeekable={isSeekable || isArriving}
            repeat={repeat}
            setAutoplay={setAutoplay}
            setRepeat={setRepeat}
          />

          {/* Title + progress */}
          {!isRadioSource && (
            <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5 overflow-hidden">
              <span
                className="block w-full truncate text-sm leading-tight font-semibold"
                title={[title, artist].filter(Boolean).join(" · ")}
              >
                {title}
                {artist ? (
                  <span className="text-muted-foreground font-normal">
                    {" "}
                    {artist}
                  </span>
                ) : null}
              </span>
              <div className="relative">
                {/* The bar keeps its room under what the track says of itself. */}
                <div className={cn(trouble && "invisible")}>
                  {isArriving ? (
                    <SeekableProgress
                      disabled
                      duration={seconds}
                      position={0}
                    />
                  ) : (
                    <TransportProgress
                      onSeek={seek}
                      trackProgress={trackProgress}
                    />
                  )}
                </div>
                {trouble ? (
                  <p
                    className={cn(
                      "line-clamp-2 text-xs",
                      trackProgress.duration > 0 && "absolute inset-0"
                    )}
                    role="status"
                  >
                    {trouble}
                  </p>
                ) : null}
              </div>
            </div>
          )}

          <DeckMenu
            className="lg:hidden"
            deckId={deckId}
            onReset={reset}
            radio={isArriving ? null : radio}
          />
        </div>
        {isArriving ? null : (
          <>
            <DeckSongLine deckId={deckId} radio={radio} />
            <DeckNextLine deckId={deckId} />
          </>
        )}
      </div>
      {isRadioSource && liveTime === null ? (
        <TransportProgress onSeek={seek} trackProgress={trackProgress} />
      ) : null}
    </div>
  );
}

function TransportProgress({
  trackProgress,
  onSeek,
}: {
  trackProgress?: { position: number; duration: number };
  onSeek: (position: number) => void;
}) {
  if (!trackProgress) {
    return null;
  }

  const isLiveStream = !Number.isFinite(trackProgress.duration);
  const hasValidDuration = trackProgress.duration > 0;

  if (isLiveStream) {
    return (
      <div className="text-muted-foreground text-2xs font-mono tabular-nums">
        {formatTime(trackProgress.position)}
      </div>
    );
  }

  if (!hasValidDuration) {
    return null;
  }

  return (
    <SeekableProgress
      duration={trackProgress.duration}
      onSeek={onSeek}
      position={trackProgress.position}
    />
  );
}

/** A seek bar with position and duration; it seeks once, on release. */
export function SeekableProgress({
  disabled = false,
  duration,
  position,
  onSeek,
}: {
  /** Keeps the bar's place while its length isn't known. */
  disabled?: boolean;
  duration: number;
  position: number;
  onSeek?: (position: number) => void;
}) {
  // Follow the pointer while dragging; seek once, on release.
  const [dragPosition, setDragPosition] = useState<number | null>(null);
  const shownPosition = dragPosition ?? position;
  const handleDrag = ([value]: number[]) => setDragPosition(value ?? 0);
  const handleCommit = ([value]: number[]) => {
    setDragPosition(null);
    onSeek?.(Math.max(0, Math.min(value ?? 0, duration)));
  };

  return (
    <div className="w-full space-y-1">
      <Slider
        aria-label="Seek position"
        disabled={disabled}
        max={duration || 1}
        min={0}
        onValueChange={handleDrag}
        onValueCommit={handleCommit}
        resetValue={[0]}
        step={1}
        value={[shownPosition]}
      />
      <div className="text-muted-foreground text-2xs flex justify-between font-mono tabular-nums">
        <span>{formatTime(shownPosition)}</span>
        <span>{duration > 0 ? formatTime(duration) : "–:––"}</span>
      </div>
    </div>
  );
}
