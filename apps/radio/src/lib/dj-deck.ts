import type {
  ChannelSelection,
  EffectConfig,
  EffectType,
  FilterConfig,
  Radio,
} from "@/lib/audio";
import { createDefaultEffectConfig } from "@/lib/audio";
import type { ChannelEffectsChange } from "@/lib/channel-effects.js";
import type {
  DeckSourceLoadIntent,
  DeckSourceLoadResult,
} from "@/lib/dj-library-sources.js";
import { onPlayer } from "@/lib/on-player/current";
import type { Platform } from "@/lib/platform-types";
import { generateId } from "@/lib/types";

export type DeckId = "deck-a" | "deck-b";
export type DjDeckLoadIntent =
  | DeckSourceLoadIntent
  | { type: "library"; radio: Radio };

/**
 * `failed` is returned only for file and remote-file loads, whose form shows
 * `message` itself; every other failure is reported in the mixer.
 */
export type DjDeckLoadResult =
  | DeckSourceLoadResult
  | { type: "failed"; message: string }
  | { type: "pending-platform"; platform: Platform };

export type DjDeckTransportIntent =
  | { type: "pause" }
  | { type: "play" }
  | { type: "reset" }
  | { type: "seek"; position: number }
  | { type: "toggle" };

export type DjDeckChange =
  | { type: "autoplay"; enabled: boolean }
  | { type: "channel-filter"; value: number }
  | { type: "cue"; enabled?: boolean }
  | { type: "device-channel-selection"; selection: ChannelSelection }
  | { type: "effect"; change: ChannelEffectsChange }
  | { type: "effects-dry-wet"; value: number }
  | { type: "filter"; filter: FilterConfig }
  | { type: "mute"; muted: boolean }
  | { type: "pan"; pan: number }
  | { type: "repeat"; enabled: boolean }
  | { type: "speed"; speed: number }
  | { type: "volume"; volume: number };

export type DjDeckHandle = {
  load: (intent: DjDeckLoadIntent) => Promise<DjDeckLoadResult>;
  transport: (intent: DjDeckTransportIntent) => Promise<void>;
  change: (change: DjDeckChange) => void;
};

/** The source form each Deck has open, if any. */
export type DjDeckPendingSources = Readonly<Record<DeckId, Platform | null>>;

export type DjDeckModule = {
  deck: (deckId: DeckId) => DjDeckHandle;
  deactivate: () => void;
  pendingSource: {
    cancel: (deckId: DeckId) => void;
    getSnapshot: () => DjDeckPendingSources;
    subscribe: (listener: () => void) => () => void;
  };
};

export type DjDeckModuleWithPendingTrack = DjDeckModule & {
  pendingTrack: {
    getSnapshot: () => Readonly<Record<DeckId, string | null>>;
    subscribe: (listener: () => void) => () => void;
  };
};

/** The decks, from before the DJ screen first shows. */
export function getDjDeckModule(): DjDeckModuleWithPendingTrack {
  if (!onPlayer.decks) {
    throw new Error("DJ mode isn't loaded yet.");
  }
  return onPlayer.decks;
}

export function createDjDeckEffectChange(
  type: EffectType,
  effectId = generateId()
): DjDeckChange {
  const effect: EffectConfig = createDefaultEffectConfig(type, effectId, 0);
  return { change: { effect, type: "add" }, type: "effect" };
}
