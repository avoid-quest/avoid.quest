import type {
  Channel,
  Mix,
  NativeEffect,
  Output,
} from "@avoid.quest/media/player";
import { current } from "@avoid.quest/media/queue";

import type { EffectConfig, FilterConfig, Radio } from "@/lib/audio";
import { localAudioUrls } from "@/lib/audio/local-audio-playlist";
import type {
  PlaybackChannelRecord,
  PlaybackSessionRecord,
} from "@/lib/collections/playback-sessions";
import type { DeckId } from "@/lib/dj-deck";
import type { OutputRoutingSettings } from "@/lib/output-routing.js";
import { isDeviceInputMetadata } from "@/lib/platform-types";
import { clampSpeed } from "@/lib/source-strip";

import { queueOf } from "./track";
import type { DeckTrack } from "./track";

export const DECKS = ["deck-a", "deck-b"] as const;

export type DeckChannel = Channel<DeckTrack>;
export type DjMix = Mix<DeckTrack>;

/** Where both decks meet. As a group it asks for Web Audio from the start, which the meters need. */
const ROOM = "room";
/** The main speaker without the main delay: a voice that comes back later is hard to talk over. */
export const DIRECT = "direct";
/** The exact filter of older sessions, as an effect before all others. */
const STRIP_FILTER = "strip-filter";

export const NO_FILTER: FilterConfig = {
  enabled: false,
  frequency: 1000,
  gain: 0,
  Q: 1,
  type: "lowpass",
};

/** The two settings of a deck that aren't one value: what it goes through, and where to. */
export const filterFields = (
  filter: FilterConfig,
  effects: DeckChannel["effects"] = []
): Pick<DeckChannel, "effects"> => {
  const { enabled, frequency, gain, Q: q, type: shape } = filter;
  const others = effects.filter(({ id }) => id !== STRIP_FILTER);
  const exact: NativeEffect = {
    enabled,
    frequency,
    gain,
    id: STRIP_FILTER,
    q,
    shape,
    type: "nativeFilter",
  };
  return { effects: enabled ? [exact, ...others] : others };
};
const sendsOf = (
  radio: Radio | null,
  mainDelayMs: number
): Pick<DeckChannel, "to"> => ({
  to:
    mainDelayMs > 0 && isDeviceInputMetadata(radio?.platformMetadata)
      ? { [DIRECT]: 1 }
      : { [ROOM]: 1 },
});

/** What a deck plays. `null` empties it, and keeps how it is set. */
export const sourceFields = (
  radio: Radio | null,
  mix: DjMix
): Pick<DeckChannel, "queue" | "to"> => ({
  queue: radio ? queueOf(radio) : undefined,
  ...sendsOf(radio, mix.outputs?.main?.delayMs ?? 0),
});

export const radioOn = (mix: DjMix, deckId: DeckId): Radio | null => {
  const queue = mix.channels[deckId]?.queue;
  return (queue && current(queue)?.radio) ?? null;
};

/** The speakers as they are set, for all modes. */
export const speakersOf = (
  settings: OutputRoutingSettings,
  main?: Output,
  cue?: Output
) => {
  const { cueDelayMs, cueOutputId, mainDelayMs, mainOutputId } = settings;
  const deviceId = mainOutputId === "default" ? undefined : mainOutputId;
  return {
    cue: {
      ...cue,
      delayMs: cueDelayMs,
      deviceId: cueOutputId === mainOutputId ? null : cueOutputId,
    },
    [DIRECT]: { ...main, delayMs: 0, deviceId },
    main: { ...main, delayMs: mainDelayMs, deviceId },
  } satisfies Record<string, Output>;
};

export function withOutputs(
  mix: DjMix,
  settings: OutputRoutingSettings
): DjMix {
  const { mainDelayMs } = settings;
  const { cue, main } = mix.outputs ?? {};
  const outputs = speakersOf(settings, main, cue);
  return {
    ...mix,
    channels: Object.fromEntries(
      Object.entries(mix.channels).map(([id, channel]) => {
        const deckId = DECKS.find((deck) => deck === id);
        return [
          id,
          deckId
            ? {
                ...channel,
                ...sendsOf(radioOn(mix, deckId), mainDelayMs),
                // Without headphones none is on CUE, or it would be in the next ones at once.
                cue: outputs.cue.deviceId !== null && channel.cue,
              }
            : channel,
        ];
      })
    ),
    outputs,
  };
}

const channelOf = (
  saved: PlaybackChannelRecord,
  side: "a" | "b",
  hasFile: (url: string) => boolean
): DeckChannel => {
  // The addresses of a picked file or folder die with the page.
  const isGone = !localAudioUrls(saved.radio).every(hasFile);
  return {
    ...filterFields(saved.filter, saved.effects),
    cue: saved.cueEnabled,
    // It had the one filter for itself.
    filter: saved.filter.enabled ? 0 : saved.channelFilter,
    loop: saved.repeat,
    muted: saved.muted,
    pan: saved.pan,
    playOn: saved.autoplay,
    queue: saved.radio && !isGone ? queueOf(saved.radio) : undefined,
    side,
    speed: clampSpeed(saved.speed),
    startAt: saved.position,
    volume: saved.volume,
    wet: saved.effectsDryWet,
  };
};

/** The saved DJ session, as what should sound. */
export function mixOf(
  session: PlaybackSessionRecord,
  settings: OutputRoutingSettings,
  hasFile: (url: string) => boolean = () => false
): DjMix {
  const deck = (id: DeckId, side: "a" | "b"): DeckChannel => {
    const saved = session.channels.find((channel) => channel.id === id);
    return saved ? channelOf(saved, side, hasFile) : { side };
  };
  return withOutputs(
    {
      channels: {
        "deck-a": deck("deck-a", "a"),
        "deck-b": deck("deck-b", "b"),
        [ROOM]: {},
      },
      crossfader: session.crossfadePosition,
      outputs: {
        cue: { volume: session.headphoneVolume },
        main: { volume: session.masterVolume },
      },
      tempo: session.tempo,
    },
    settings
  );
}

const isStripFilter = (
  effect: NonNullable<DeckChannel["effects"]>[number]
): effect is Extract<NativeEffect, { type: "nativeFilter" }> =>
  effect.id === STRIP_FILTER && effect.type === "nativeFilter";

const filterOf = (effects: DeckChannel["effects"] = []): FilterConfig => {
  const {
    frequency = NO_FILTER.frequency,
    gain = NO_FILTER.gain,
    q = NO_FILTER.Q,
    shape = NO_FILTER.type,
  } = effects.find(isStripFilter) ?? {};
  return {
    enabled: effects.some(isStripFilter),
    frequency,
    gain,
    Q: q,
    type: shape,
  };
};

/** The effects that the deck shows and saves. */
export const effectsOf = ({ effects = [] }: DeckChannel): EffectConfig[] =>
  // Only `mixOf` and Radio's own effect changes put any here.
  effects.filter(({ id }) => id !== STRIP_FILTER) as EffectConfig[];

type SavedDeck = Omit<PlaybackChannelRecord, "id" | "order" | "role">;
type SavedMixer = Pick<
  PlaybackSessionRecord,
  "crossfadePosition" | "headphoneVolume" | "masterVolume" | "tempo"
>;

/** A mix as Radio saves it, with each deck's radio at the address it plays from. */
export interface SavedMix {
  readonly decks: Readonly<Record<DeckId, SavedDeck>>;
  readonly mixer: SavedMixer;
}

export function savedOf(
  mix: DjMix,
  playing: (track: DeckTrack) => Radio = ({ radio }) => radio
): SavedMix {
  const deck = (id: DeckId): SavedDeck => {
    const channel = mix.channels[id] ?? {};
    const track = channel.queue && current(channel.queue);
    return {
      autoplay: channel.playOn ?? true,
      channelFilter: channel.filter ?? 0,
      cueEnabled: channel.cue ?? false,
      effects: effectsOf(channel),
      effectsDryWet: channel.wet ?? 1,
      filter: filterOf(channel.effects),
      muted: channel.muted ?? false,
      pan: channel.pan ?? 0,
      // At its beginning kit's sums may round to just below 0, which no session takes.
      position: channel.startAt && Math.max(0, channel.startAt),
      radio: track ? (playing(track) as SavedDeck["radio"]) : null,
      repeat: channel.loop ?? false,
      speed: channel.speed ?? 1,
      volume: channel.volume ?? 1,
    };
  };
  return {
    decks: { "deck-a": deck("deck-a"), "deck-b": deck("deck-b") },
    mixer: {
      crossfadePosition: mix.crossfader ?? 0.5,
      headphoneVolume: mix.outputs?.cue?.volume ?? 1,
      masterVolume: mix.outputs?.main?.volume ?? 1,
      tempo: mix.tempo ?? 120,
    },
  };
}
