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

/** A server that gives no picture in this time holds up nothing any longer. */
const PATIENCE_MS = 5000;

/**
 * Tells what is on once its picture is there, so that both change together, until you call what it
 * gives. Safari shows nothing in place of a picture that can't be had: that one goes, for the logo.
 */
export const whenPictured = (
  radio: Radio,
  now: OnAir | null,
  tell: (now: OnAir | null) => void
): (() => void) => {
  const [picture] = now?.images?.length ? getArtwork(radio, now) : [];
  if (!(now && picture)) {
    tell(now);
    return () => undefined;
  }
  const image = new Image();
  const timer = setTimeout(tell, PATIENCE_MS, now);
  const settle = (pictured: OnAir) => () => {
    clearTimeout(timer);
    tell(pictured);
  };
  const show = settle(now);
  const showLogo = settle({ ...now, images: [] });
  image.addEventListener("load", show);
  image.addEventListener("error", showLogo);
  image.src = picture.src;
  return () => {
    clearTimeout(timer);
    image.removeEventListener("load", show);
    image.removeEventListener("error", showLogo);
  };
};
