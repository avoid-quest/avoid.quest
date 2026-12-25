import { sanitizeForBluetooth as kitSanitizeForBluetooth } from "@avoid.quest/media/playback";
import type { MediaSessionMetadataInput } from "@avoid.quest/media/playback";
import { useEffect } from "react";

import type { Radio } from "@/lib/audio";
import { playingName } from "@/lib/external-url/metadata-helpers";
import {
  formatRadioDocumentTitle,
  getArtwork,
  getMediaSessionText,
  IDLE_RADIO_DOCUMENT_TITLE,
  RADIO_DOCUMENT_TITLE_SUFFIX,
} from "@/lib/metadata/display";
import type { LiveStatus } from "@/lib/metadata/types";
import { onPlayer } from "@/lib/on-player/current";

/**
 * Sanitizes a string for safe use in AVRCP/Bluetooth metadata.
 * Accented letters keep their base letter and typographic punctuation
 * becomes ASCII; other non-Latin characters are dropped. Collapses
 * whitespace, falls back to "Radio".
 */
export function sanitizeForBluetooth(str: string): string {
  return kitSanitizeForBluetooth(str, "Radio");
}

type MediaSessionOptions =
  | {
      mode: "single";
      radio: Radio | null;
      isPlaying: boolean;
      metadata?: LiveStatus | null;
      /** New for every station that is chosen, also for the same song. */
      soundId?: string | null;
    }
  | { mode: "node"; radios: Radio[]; playingCount: number }
  | {
      mode: "dj";
      deckA: Radio | null;
      deckB: Radio | null;
      isPlaying: boolean;
    };

const NODE_PATCH_TITLE = "Node patch";

function buildTitle(options: MediaSessionOptions): string {
  if (options.mode === "single") {
    return formatRadioDocumentTitle(options);
  }
  if (options.mode === "node") {
    return options.playingCount > 0
      ? `${NODE_PATCH_TITLE} (${options.playingCount})${RADIO_DOCUMENT_TITLE_SUFFIX}`
      : IDLE_RADIO_DOCUMENT_TITLE;
  }
  // dj
  const deckInfo = buildDjDeckInfo(options.deckA, options.deckB);
  return deckInfo
    ? `${deckInfo}${RADIO_DOCUMENT_TITLE_SUFFIX}`
    : IDLE_RADIO_DOCUMENT_TITLE;
}

function buildDjDeckInfo(
  deckA: Radio | null,
  deckB: Radio | null
): string | null {
  if (deckA && deckB) {
    return `${playingName(deckA)} | ${playingName(deckB)}`;
  }
  if (deckA) {
    return playingName(deckA);
  }
  if (deckB) {
    return playingName(deckB);
  }
  return null;
}

/** What the lock screen shows of Single. Of DJ mode and Node the player knows it by itself. */
function buildMetadataInput(
  options: MediaSessionOptions
): MediaSessionMetadataInput | null {
  if (options.mode !== "single" || !options.radio) {
    return null;
  }
  const text = getMediaSessionText({
    metadata: options.metadata,
    radio: options.radio,
  });
  return {
    ...(options.metadata?.album ? { album: options.metadata.album } : {}),
    artist: text.artist,
    artwork: getArtwork(options.radio, options.metadata),
    title: text.title,
  };
}

const toImages = (addresses: string): MediaImage[] =>
  addresses.split("\n").map((src) => ({ src }));

/** The document's title, and what the lock screen shows of Single. */
export function useMediaSession(options: MediaSessionOptions): void {
  const documentTitle = buildTitle(options);
  const metadata = buildMetadataInput(options);
  const metaTitle = metadata?.title ?? null;
  const metaArtist = metadata?.artist ?? null;
  const metaAlbum = metadata?.album ?? null;
  // By its address, as every render makes another list.
  const metaArtwork = metadata?.artwork?.map(({ src }) => src).join("\n") ?? "";
  const soundId = options.mode === "single" ? options.soundId : undefined;

  // biome-ignore lint/correctness/useExhaustiveDependencies: a station that was just chosen has no song yet
  useEffect(() => {
    if (metaTitle !== null) {
      onPlayer.single?.show({
        ...(metaAlbum ? { album: metaAlbum } : {}),
        ...(metaArtist ? { artist: metaArtist } : {}),
        ...(metaArtwork ? { artwork: toImages(metaArtwork) } : {}),
        title: metaTitle,
      });
    }
  }, [metaAlbum, metaArtist, metaArtwork, metaTitle, soundId]);

  useEffect(() => {
    document.title = documentTitle;
  }, [documentTitle]);
  useEffect(
    () => () => {
      document.title = IDLE_RADIO_DOCUMENT_TITLE;
    },
    []
  );
}
