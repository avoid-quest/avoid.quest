import { emptyQueue } from "@avoid.quest/media/queue";
import type { Queue } from "@avoid.quest/media/queue";

import type { Radio } from "@/lib/audio";
import { validatePlaybackStreamUrl } from "@/lib/audio/playback/url-validation";
import {
  atTrack,
  getCurrentTrackIndex,
  isCollection,
} from "@/lib/external-url/metadata-helpers";
import type { PlatformTrack } from "@/lib/platform-types";
import { streamFormatOf } from "@/lib/source-strip";
import { generateId } from "@/lib/types";

export interface DeckTrack {
  readonly id: string;
  readonly radio: Radio;
  readonly echoCancellation?: boolean | undefined;
}

export const trackOf = (radio: Radio): DeckTrack => ({
  id: generateId(),
  radio,
});

const addressOf = (track: PlatformTrack): string => {
  const lazy = "videoId" in track && track.videoId ? `yt:${track.videoId}` : "";
  const known = validatePlaybackStreamUrl(track.streamUrl || lazy);
  return known.ok ? known.normalizedUrl : "";
};

export function queueOf(radio: Radio): Queue<DeckTrack> {
  const metadata = radio.platformMetadata;
  const tracks: readonly PlatformTrack[] =
    metadata &&
    isCollection(metadata) &&
    "tracks" in metadata &&
    Array.isArray(metadata.tracks)
      ? metadata.tracks
      : [];
  const now = getCurrentTrackIndex(metadata, radio.streamUrl);
  const playing = trackOf(tracks.length > 0 ? atTrack(radio, now) : radio);
  const entries = tracks.flatMap((track, index) => {
    if (index === now) {
      return [playing];
    }
    const streamUrl = addressOf(track);
    return streamUrl
      ? [
          trackOf({
            ...atTrack(radio, index),
            streamFormat: streamFormatOf(radio, streamUrl),
            streamUrl,
          }),
        ]
      : [];
  });
  return {
    ...emptyQueue,
    currentIndex: Math.max(0, entries.indexOf(playing)),
    entries: entries.length > 0 ? entries : [playing],
    maxEntries: Math.max(emptyQueue.maxEntries, entries.length + 1),
  };
}
