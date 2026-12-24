import type { MediaSessionMetadataInput } from "@avoid.quest/media/playback";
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

/** What plays: a station, a song, an input, or one track of an album. */
export interface DeckTrack {
  /** Another one for every load, so that loading the same station again starts it anew. */
  readonly id: string;
  readonly radio: Radio;
  /** What the lock screen shows of it, such as the song of a station. */
  readonly shown?: MediaSessionMetadataInput | undefined;
  /** For a microphone that hears its own speaker. */
  readonly echoCancellation?: boolean | undefined;
}

export const trackOf = (radio: Radio): DeckTrack => ({
  id: generateId(),
  radio,
});

/** The address a track is asked for by, "" when it has none. */
const addressOf = (track: PlatformTrack): string => {
  const lazy = "videoId" in track && track.videoId ? `yt:${track.videoId}` : "";
  const known = validatePlaybackStreamUrl(track.streamUrl || lazy);
  return known.ok ? known.normalizedUrl : "";
};

/** A radio as what its deck plays through: an album from the track it is at, or itself alone. */
export function queueOf(radio: Radio): Queue<DeckTrack> {
  const metadata = radio.platformMetadata;
  // A restored or imported session is read loosely: a malformed list is none.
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
