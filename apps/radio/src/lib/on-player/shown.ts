import { sanitizeForBluetooth } from "@avoid.quest/media/playback";
import type { MediaSessionMetadataInput } from "@avoid.quest/media/playback";

import type { Radio } from "@/lib/audio";
import { getArtwork, getMediaSessionText } from "@/lib/metadata/display";
import type { OnAir } from "@/lib/metadata/display";
import { isSameRadio } from "@/lib/same-radio";

/** What the lock screen says of the one that is heard, in letters that no car radio fails at. */
export const shownOf = (
  radio: Radio,
  /** What is on, and where: of another station it says nothing. */
  known: { readonly now: OnAir | null; readonly radio: Radio } | undefined
): MediaSessionMetadataInput => {
  const onAir = known && isSameRadio(known.radio, radio) ? known.now : null;
  const { album, artist, title } = getMediaSessionText({
    metadata: onAir,
    radio,
  });
  const name = sanitizeForBluetooth(radio.name, "Radio");
  // Android has two lines, so the station stands beside who plays on it.
  const second = [artist, album]
    .map((part) => sanitizeForBluetooth(part))
    .filter(Boolean);
  return {
    artist: second.join(" - ") || name,
    artwork: getArtwork(radio, onAir),
    title: sanitizeForBluetooth(title, name),
  };
};
