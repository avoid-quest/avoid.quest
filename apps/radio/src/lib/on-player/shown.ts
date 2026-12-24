import type { MediaSessionMetadataInput } from "@avoid.quest/media/playback";

import type { Radio } from "@/lib/audio";
import { playingName } from "@/lib/external-url/metadata-helpers";
import { sanitizeForBluetooth } from "@/lib/hooks/use-media-session";
import { getArtwork } from "@/lib/metadata/display";

export const inPlainLetters = ({
  album,
  artist,
  artwork,
  title,
}: MediaSessionMetadataInput): MediaSessionMetadataInput => ({
  ...(album ? { album: sanitizeForBluetooth(album) } : {}),
  ...(artist ? { artist: sanitizeForBluetooth(artist) } : {}),
  ...(artwork?.length ? { artwork } : {}),
  title: sanitizeForBluetooth(title),
});

/** What the lock screen shows of all that plays together, with the picture of the first. */
export const shownTogether = (
  radios: readonly Radio[]
): MediaSessionMetadataInput => {
  const [first] = radios;
  return inPlainLetters({
    artwork: first && getArtwork(first),
    title: radios.map(playingName).join(" | "),
  });
};
