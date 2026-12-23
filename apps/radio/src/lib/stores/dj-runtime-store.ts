import { Store, useStore } from "@tanstack/react-store";

import type { Radio } from "@/lib/audio";
import {
  DECK_A_CHANNEL_ID,
  DECK_B_CHANNEL_ID,
} from "@/lib/collections/playback-sessions";

import {
  getPlaybackChannelRuntime,
  resetAllPlaybackRuntime,
} from "./playback-runtime-store";

type DjUiState = {
  activeDragRadio: Radio | null;
  /** What went wrong, by the deck it belongs to, and under "" for the whole mixer. */
  errors: Readonly<Record<string, string | undefined>>;
};

const MIXER = "";

const djUiStore = new Store<DjUiState>({
  activeDragRadio: null,
  errors: {},
});

/** What went wrong on a deck, or in the mixer itself. */
export function useDjError(channelId = MIXER): string | null {
  return useStore(djUiStore, (state) => state.errors[channelId] ?? null);
}

export function getDjError(channelId = MIXER): string | null {
  return djUiStore.state.errors[channelId] ?? null;
}

export function setDjError(
  error: string | null,
  channelId: string | null = null
) {
  djUiStore.setState((state) => ({
    ...state,
    errors: { ...state.errors, [channelId ?? MIXER]: error ?? undefined },
  }));
}

export function clearDjErrors() {
  djUiStore.setState((state) => ({ ...state, errors: {} }));
}

export function resetAllDjRuntime() {
  resetAllPlaybackRuntime();
  djUiStore.setState(() => ({
    activeDragRadio: null,
    errors: {},
  }));
}

export function getDjRuntimeState() {
  return {
    deckA: getPlaybackChannelRuntime(DECK_A_CHANNEL_ID),
    deckAPeakLevel: getPlaybackChannelRuntime(DECK_A_CHANNEL_ID).peakLevel,
    deckB: getPlaybackChannelRuntime(DECK_B_CHANNEL_ID),
    deckBPeakLevel: getPlaybackChannelRuntime(DECK_B_CHANNEL_ID).peakLevel,
    ui: {
      activeDragRadio: djUiStore.state.activeDragRadio,
    },
  };
}

export function getDeckARuntime() {
  return getPlaybackChannelRuntime(DECK_A_CHANNEL_ID);
}

export function getDeckBRuntime() {
  return getPlaybackChannelRuntime(DECK_B_CHANNEL_ID);
}
