import { sanitizeForBluetooth } from "@avoid.quest/media/playback";
import type { MediaSessionMetadataInput } from "@avoid.quest/media/playback";

import type { Radio } from "@/lib/audio";
import { getArtwork, getMediaSessionText } from "@/lib/metadata/display";
import type { OnAir } from "@/lib/metadata/display";
import { isSameRadio } from "@/lib/same-radio";

export const shownOf = (
  radio: Radio,
  known: { readonly now: OnAir | null; readonly radio: Radio } | undefined
): MediaSessionMetadataInput => {
  const onAir = known && isSameRadio(known.radio, radio) ? known.now : null;
  const { album, artist, title } = getMediaSessionText({
    metadata: onAir,
    radio,
  });
  const name = sanitizeForBluetooth(radio.name, "Radio");
  const second = [artist, album]
    .map((part) => sanitizeForBluetooth(part))
    .filter(Boolean);
  return {
    artist: second.join(" - ") || name,
    artwork: getArtwork(radio, onAir),
    title: sanitizeForBluetooth(title, name),
  };
};

const PATIENCE_MS = 5000;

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
