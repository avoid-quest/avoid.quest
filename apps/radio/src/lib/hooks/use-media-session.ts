import {
  createMediaSessionController,
  sanitizeForBluetooth as kitSanitizeForBluetooth,
} from "@avoid.quest/media/playback";
import type {
  MediaSessionController,
  MediaSessionMetadataInput,
} from "@avoid.quest/media/playback";
import { useEffect, useRef } from "react";

import type { Radio } from "@/lib/audio";
import { acquireScopedSync } from "@/lib/effect-scope";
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
import { isOnPlayer } from "@/lib/on-player/switch";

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

/** "2 stations playing"; plain ASCII, so it is safe for AVRCP as is. */
function formatPlayingCount(count: number): string {
  return `${count} ${count === 1 ? "station" : "stations"} playing`;
}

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

function buildMetadataInput(
  options: MediaSessionOptions
): MediaSessionMetadataInput | null {
  if (options.mode === "single") {
    if (!options.radio) {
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
  if (options.mode === "node") {
    return options.playingCount > 0
      ? {
          artist: formatPlayingCount(options.playingCount),
          title: NODE_PATCH_TITLE,
        }
      : { title: NODE_PATCH_TITLE };
  }
  // dj
  const deckInfo = buildDjDeckInfo(options.deckA, options.deckB);
  if (!deckInfo) {
    return null;
  }
  const radio = options.deckA ?? options.deckB;
  return { artwork: radio ? getArtwork(radio) : [], title: deckInfo };
}

const toImages = (addresses: string): MediaImage[] =>
  addresses.split("\n").map((src) => ({ src }));

function isAnyPlaying(options: MediaSessionOptions): boolean {
  if (options.mode === "node") {
    return options.playingCount > 0;
  }
  return options.isPlaying;
}

/**
 * Hook to manage navigator.mediaSession metadata and document title
 * for Bluetooth AVRCP compatibility. Only adds metadata on top of
 * existing behavior — does not modify any playback logic.
 */
export function useMediaSession(options: MediaSessionOptions): void {
  const controllerRef = useRef<MediaSessionController | null>(null);
  // Kit's player looks after the lock screen by itself.
  const isLookedAfter =
    (options.mode === "dj" && onPlayer.decks !== undefined) ||
    (options.mode === "node" && isOnPlayer()) ||
    (options.mode === "single" && onPlayer.single !== undefined);

  useEffect(() => {
    if (isLookedAfter) {
      return () => {
        document.title = IDLE_RADIO_DOCUMENT_TITLE;
      };
    }
    const { release, value: controller } = acquireScopedSync(
      createMediaSessionController({
        avrcpFallback: "Radio",
        enableKeepAlive: false,
        sanitizeAvrcp: true,
      })
    );
    controllerRef.current = controller;
    return () => {
      controllerRef.current = null;
      document.title = IDLE_RADIO_DOCUMENT_TITLE;
      release();
    };
  }, [isLookedAfter]);

  const documentTitle = buildTitle(options);
  const playbackState: MediaSessionPlaybackState = isAnyPlaying(options)
    ? "playing"
    : "paused";
  const metadata = buildMetadataInput(options);
  const metaTitle = metadata?.title ?? null;
  const metaArtist = metadata?.artist ?? null;
  const metaAlbum = metadata?.album ?? null;
  // By its address, as every render makes another list.
  const metaArtwork = metadata?.artwork?.map(({ src }) => src).join("\n") ?? "";

  const isSingle = options.mode === "single";
  const soundId = options.mode === "single" ? options.soundId : undefined;

  // biome-ignore lint/correctness/useExhaustiveDependencies: a station that was just chosen has no song yet
  useEffect(() => {
    if (isSingle && metaTitle !== null) {
      onPlayer.single?.show({
        ...(metaAlbum ? { album: metaAlbum } : {}),
        ...(metaArtist ? { artist: metaArtist } : {}),
        ...(metaArtwork ? { artwork: toImages(metaArtwork) } : {}),
        title: metaTitle,
      });
    }
  }, [isSingle, metaAlbum, metaArtist, metaArtwork, metaTitle, soundId]);

  useEffect(() => {
    document.title = documentTitle;
    const controller = controllerRef.current;
    if (!controller) {
      return;
    }
    controller.setPlaybackState(playbackState);
    if (metaTitle !== null) {
      controller.setMetadata({
        ...(metaAlbum ? { album: metaAlbum } : {}),
        ...(metaArtist ? { artist: metaArtist } : {}),
        ...(metaArtwork ? { artwork: toImages(metaArtwork) } : {}),
        title: metaTitle,
      });
    } else if (typeof navigator !== "undefined" && navigator.mediaSession) {
      navigator.mediaSession.metadata = null;
    }
  }, [
    documentTitle,
    metaAlbum,
    metaArtist,
    metaArtwork,
    metaTitle,
    playbackState,
  ]);
}
