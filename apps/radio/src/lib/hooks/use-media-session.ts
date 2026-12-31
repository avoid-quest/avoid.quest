import { useSelector } from "@tanstack/react-store";
import { useEffect } from "react";

import type { Radio } from "@/lib/audio";
import { playingName } from "@/lib/external-url/metadata-helpers";
import {
  formatRadioDocumentTitle,
  IDLE_RADIO_DOCUMENT_TITLE,
  RADIO_DOCUMENT_TITLE_SUFFIX,
} from "@/lib/metadata/display";
import type { LiveStatus } from "@/lib/metadata/types";
import { leadStore, modes } from "@/lib/player/current";
import { useSongOnAir } from "@/lib/stores/song-question-store";

import { useRadioMetadata } from "./use-radio-metadata";

type MediaSessionOptions =
  | {
      mode: "single";
      radio: Radio | null;
      isPlaying: boolean;
      metadata?: LiveStatus | null;
    }
  | { mode: "node"; playingCount: number }
  | { mode: "dj"; deckA: Radio | null; deckB: Radio | null };

function buildTitle(options: MediaSessionOptions): string {
  if (options.mode === "single") {
    return formatRadioDocumentTitle(options);
  }
  if (options.mode === "node") {
    return options.playingCount > 0
      ? `Node patch (${options.playingCount})${RADIO_DOCUMENT_TITLE_SUFFIX}`
      : IDLE_RADIO_DOCUMENT_TITLE;
  }
  const decks = [options.deckA, options.deckB].filter(
    (radio) => radio !== null
  );
  return decks.length > 0
    ? `${decks.map(playingName).join(" | ")}${RADIO_DOCUMENT_TITLE_SUFFIX}`
    : IDLE_RADIO_DOCUMENT_TITLE;
}

/** Tells the player what is on at the one that is heard, also while nobody sees the page. */
function useOnAir(): void {
  const { isPlaying, radio } = useSelector(leadStore);
  const { metadata } = useRadioMetadata({
    background: true,
    poll: isPlaying,
    radio,
  });
  const song = useSongOnAir(radio);
  const now = song ?? metadata;
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the player, which says on the lock screen what is on
  useEffect(() => {
    if (radio) {
      modes.tellOnAir?.(radio, now);
    }
  }, [now, radio]);
}

/** The document's title, and what the player says on the lock screen. */
export function useMediaSession(options: MediaSessionOptions): void {
  useOnAir();
  const documentTitle = buildTitle(options);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the title of the tab
  useEffect(() => {
    document.title = documentTitle;
  }, [documentTitle]);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the title of the tab, which names nothing once the mode is gone
  useEffect(
    () => () => {
      document.title = IDLE_RADIO_DOCUMENT_TITLE;
    },
    []
  );
}
