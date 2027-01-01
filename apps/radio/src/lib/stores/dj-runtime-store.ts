import { Store, useSelector } from "@tanstack/react-store";

import type { Radio } from "@/lib/audio";
import {
  DECK_A_CHANNEL_ID,
  DECK_B_CHANNEL_ID,
} from "@/lib/collections/playback-sessions";

import { getPlaybackChannelRuntime } from "./playback-runtime-store";

type DjUiState = {
  activeDragRadio: Radio | null;
  errors: Readonly<Record<string, string | undefined>>;
};

const MIXER = "";

const djUiStore = new Store<DjUiState>({
  activeDragRadio: null,
  errors: {},
});

export function useDjError(channelId = MIXER): string | null {
  return useSelector(djUiStore, (state) => state.errors[channelId] ?? null);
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

export function getDjRuntimeState() {
  return {
    deckA: getPlaybackChannelRuntime(DECK_A_CHANNEL_ID),
    deckB: getPlaybackChannelRuntime(DECK_B_CHANNEL_ID),
    ui: {
      activeDragRadio: djUiStore.state.activeDragRadio,
    },
  };
}
