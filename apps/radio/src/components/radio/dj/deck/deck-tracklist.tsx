// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers
import { Button, cn, ScrollArea, Spinner } from "@avoid.quest/ui";
import { ChevronLeftIcon, ChevronRightIcon, PlayIcon } from "lucide-react";
import { useSyncExternalStore } from "react";

import { validatePlaybackStreamUrl } from "@/lib/audio/playback/url-validation";
import { getDjDeckModule } from "@/lib/dj-deck";
import { formatPlatformDuration } from "@/lib/external-url/utils";
import type { PlatformTrack } from "@/lib/platform-types";

import { useDeckContext } from "./deck-context";

export function getTrackPlayUrl(track: PlatformTrack): string {
  let candidate = "";
  if (track.streamUrl) {
    candidate = track.streamUrl;
  }
  if (!candidate && "videoId" in track && track.videoId) {
    candidate = `yt:${track.videoId}`;
  }

  if (!candidate) {
    return "";
  }

  const validation = validatePlaybackStreamUrl(candidate);
  return validation.ok ? validation.normalizedUrl : "";
}

/** The nearest playable track before or after the current one, or -1. */
export function findPlayableIndexInDirection(
  tracks: PlatformTrack[],
  currentTrackIndex: number,
  direction: -1 | 1
): number {
  let targetIndex = currentTrackIndex + direction;
  while (targetIndex >= 0 && targetIndex < tracks.length) {
    const track = tracks[targetIndex];
    if (track && getTrackPlayUrl(track)) {
      return targetIndex;
    }
    targetIndex += direction;
  }

  return -1;
}

function getTrackKey(track: PlatformTrack) {
  return [
    "videoId" in track ? track.videoId : "",
    track.streamUrl,
    "title" in track ? track.title : track.name,
    track.duration ?? "",
    "trackNumber" in track ? (track.trackNumber ?? "") : "",
  ].join(":");
}

function TracklistNavigation({
  tracks,
  currentTrackIndex,
  onPlay,
}: {
  tracks: PlatformTrack[];
  currentTrackIndex: number;
  onPlay: (trackIndex: number) => void;
}) {
  const next = findPlayableIndexInDirection(tracks, currentTrackIndex, 1);
  const previous = findPlayableIndexInDirection(tracks, currentTrackIndex, -1);
  const handlePrevious = () => onPlay(previous);
  const handleNext = () => onPlay(next);

  return (
    <div className="flex items-center gap-1">
      <Button
        aria-label="Previous track"
        className="[@media(pointer:coarse)]:size-9"
        disabled={previous === -1}
        onClick={handlePrevious}
        size="icon-sm"
        variant="ghost"
      >
        <ChevronLeftIcon className="size-3.5" />
      </Button>
      <Button
        aria-label="Next track"
        className="[@media(pointer:coarse)]:size-9"
        disabled={next === -1}
        onClick={handleNext}
        size="icon-sm"
        variant="ghost"
      >
        <ChevronRightIcon className="size-3.5" />
      </Button>
    </div>
  );
}

function TrackRow({
  track,
  index,
  isCurrent,
  isPending,
  onPlay,
}: {
  track: PlatformTrack;
  index: number;
  isCurrent: boolean;
  isPending: boolean;
  onPlay: (trackIndex: number) => void;
}) {
  const handlePlay = () => onPlay(index);

  return (
    <button
      aria-busy={isPending}
      className={cn(
        "hover:bg-muted/40 focus-visible:ring-ring/50 flex w-full items-center gap-2 rounded-md px-2 py-1 text-left transition-colors outline-none focus-visible:ring-3",
        isCurrent && "bg-muted/40 font-medium"
      )}
      onClick={handlePlay}
      type="button"
    >
      <div className="flex size-4 shrink-0 items-center justify-center">
        {isPending && (
          <Spinner aria-label="Loading track" className="size-2.5" />
        )}
        {!isPending && isCurrent && (
          <PlayIcon aria-label="Current track" className="size-2.5" />
        )}
        {!(isPending || isCurrent) && (
          <span className="text-muted-foreground text-2xs font-mono tabular-nums">
            {index + 1}
          </span>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-xs">
          {"title" in track ? track.title : track.name}
        </div>
      </div>
      {track.duration ? (
        <span className="text-muted-foreground text-2xs shrink-0 font-mono tabular-nums">
          {formatPlatformDuration(track.duration)}
        </span>
      ) : null}
    </button>
  );
}

type TracklistViewProps = {
  tracks: PlatformTrack[];
  currentTrackIndex: number;
  /** Plays the track at an index by its play URL; the caller surfaces errors. */
  onPlayTrack: (url: string, trackIndex: number) => Promise<unknown>;
  className?: string;
  pendingTrackUrl?: string | null;
};

/**
 * An album's or playlist's tracks with previous and next, the current one
 * marked. Presentational: a DJ deck and a Node Track each say what a pick
 * plays.
 */
export function TracklistView({
  tracks,
  currentTrackIndex,
  onPlayTrack,
  className,
  pendingTrackUrl,
}: TracklistViewProps) {
  const playTrack = (trackIndex: number) => {
    const track = tracks[trackIndex];
    const url = track && getTrackPlayUrl(track);
    if (url) {
      onPlayTrack(url, trackIndex).catch(() => {
        // Errors are surfaced by deck actions/telemetry.
      });
    }
  };

  return (
    <div className={cn("space-y-1.5", className)}>
      <TracklistNavigation
        currentTrackIndex={currentTrackIndex}
        onPlay={playTrack}
        tracks={tracks}
      />
      <div className="border-border-subtle h-40 rounded-md border">
        <ScrollArea className="h-full">
          <div className="space-y-0.5 p-1">
            {tracks.map((track, index) => (
              <TrackRow
                index={index}
                isCurrent={index === currentTrackIndex}
                isPending={
                  !!pendingTrackUrl &&
                  getTrackPlayUrl(track) === pendingTrackUrl
                }
                // oxlint-disable-next-line react/no-array-index-key -- A playlist can hold the same track twice.
                key={`${index}:${getTrackKey(track)}`}
                onPlay={playTrack}
                track={track}
              />
            ))}
          </div>
        </ScrollArea>
      </div>
    </div>
  );
}

export function DeckTracklist({ className }: { className?: string }) {
  const { tracks, currentTrackIndex, hasTracklist, loadTrack, deckId } =
    useDeckContext();

  const { pendingTrack } = getDjDeckModule();
  const pendingTracks = useSyncExternalStore(
    pendingTrack.subscribe,
    pendingTrack.getSnapshot,
    pendingTrack.getSnapshot
  );

  if (!(hasTracklist && tracks) || tracks.length === 0) {
    return null;
  }

  return (
    <TracklistView
      className={className}
      currentTrackIndex={currentTrackIndex}
      onPlayTrack={loadTrack}
      pendingTrackUrl={pendingTracks[deckId]}
      tracks={tracks}
    />
  );
}
