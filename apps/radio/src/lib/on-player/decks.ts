import { edit } from "@avoid.quest/media/player";
import type { Player } from "@avoid.quest/media/player";
import { current, skipTo, update } from "@avoid.quest/media/queue";
import { Effect, Result } from "effect";

import type { FileAudioMetadata } from "@/lib/audio/file-metadata";
import {
  extractFileMetadata,
  revokeFileObjectUrl,
} from "@/lib/audio/file-metadata";
import {
  loadLocalAudioPlaylist,
  localAudioUrls,
} from "@/lib/audio/local-audio-playlist";
import { DisplayAudioError } from "@/lib/audio/playback/display-audio";
import type { Radio } from "@/lib/audio/playback/types";
import { validatePlaybackStreamUrl } from "@/lib/audio/playback/url-validation";
import { getBrowserStorage } from "@/lib/browser-storage";
import { changeEffectTree } from "@/lib/channel-effects";
import { updatePlaybackChannel } from "@/lib/collections/playback-sessions";
import type {
  PlaybackChannelRecord,
  PlaybackSessionRecord,
} from "@/lib/collections/playback-sessions";
import type {
  DeckId,
  DjDeckChange,
  DjDeckHandle,
  DjDeckLoadIntent,
  DjDeckLoadResult,
  DjDeckModuleWithPendingTrack,
  DjDeckPendingSources,
  DjDeckTransportIntent,
} from "@/lib/dj-deck";
import { getDeckLibrarySourceIntent } from "@/lib/dj-library-sources.js";
import { resolveDjPlatformStreamUrl } from "@/lib/dj-platform-stream-port.js";
import { captureDjError, clearDjErrorSurface } from "@/lib/dj/dj-error-surface";
import { acquireScopedSync } from "@/lib/effect-scope";
import type { ScopedValue } from "@/lib/effect-scope";
import { refreshTrackProgress } from "@/lib/hooks/track-progress-state";
import type { OutputRoutingSettings } from "@/lib/output-routing.js";
import { loadPlatformItem } from "@/lib/platform-item-loader";
import type { ResolvePlatformStream } from "@/lib/platform-stream-refresh";
import type { DeviceInputMetadata, Platform } from "@/lib/platform-types";
import { isDeviceInputMetadata } from "@/lib/platform-types";
import { createPlaybackActionError } from "@/lib/playback-action-errors.js";
import { isSameRadio } from "@/lib/playback-actions-shared.js";
import { clampSpeed } from "@/lib/source-strip";
import { getDjSession } from "@/lib/stores/dj-desk-store";
import { setDjError } from "@/lib/stores/dj-runtime-store";

import { createAddresses } from "./address";
import { keepDesk, keptDesk } from "./kept-desk";
import {
  DECKS,
  effectsOf,
  filterFields,
  mixOf,
  NO_FILTER,
  radioOn,
  sourceFields,
  withOutputs,
} from "./mix";
import type { DeckChannel, DjMix } from "./mix";
import type { OpenPlayer } from "./player";
import { pressPause } from "./press";
import { createScreen, createShown } from "./screen";
import { shownTogether } from "./shown";
import { queueOf } from "./track";
import type { DeckTrack } from "./track";

export interface DecksOnPlayerOptions {
  readonly loadFile?: (file: File) => Promise<FileAudioMetadata>;
  readonly loadItem?: typeof loadPlatformItem;
  readonly openPlayer: OpenPlayer;
  readonly releaseFileUrl?: (url: string) => void;
  readonly resolveStream?: ResolvePlatformStream;
}

const localFile = (deckId: DeckId, metadata: FileAudioMetadata): Radio => ({
  description: "Local File",
  enabled: true,
  id: `local-file-${deckId}-${Date.now()}`,
  name: metadata.displayName,
  platformMetadata: {
    itemType: "track",
    platform: "local-file",
    url: "",
    ...metadata,
  },
  streamUrl: metadata.objectUrl,
});

const deviceInput = (
  deckId: DeckId,
  {
    capture,
    deviceId,
    deviceLabel,
    sourceUrl,
  }: Extract<DjDeckLoadIntent, { type: "device-input" }>
): Radio => ({
  description: capture ? "Shared tab audio" : "Device input (mic/line-in)",
  enabled: true,
  id: `device-input-${deckId === "deck-a" ? "left" : "right"}`,
  name: deviceLabel,
  platformMetadata: {
    ...(capture ? { capture, sourceUrl } : {}),
    channelCount: 2,
    channelSelection: { left: 0, right: 1 },
    deviceId,
    deviceLabel,
    itemType: "track",
    platform: "device-input",
    url: "",
  },
  streamUrl: "",
});

const LOUD_KEY = "radio-dj-loud-";
/**
 * Radio's own engine stops at full level after the crossfader, and this one doesn't: a fader left
 * above 100 % there would be up to 4 dB louder here than anybody has heard it. It opens at 100 %,
 * unless it stood there on this engine.
 */
const createLoudFaders = () => {
  /** For as long as the page is open, where nothing can be saved. */
  const here = new Map<string, string>();
  const storage = getBrowserStorage("localStorage");
  return {
    known: ({ id, volume }: PlaybackChannelRecord): number =>
      volume <= 1 ||
      [here.get(id), storage?.getItem(LOUD_KEY + id)].includes(String(volume))
        ? volume
        : 1,
    note: ({ channels }: DjMix): void => {
      for (const id of DECKS) {
        const { volume = 1 } = channels[id] ?? {};
        if (volume > 1 && here.get(id) !== String(volume)) {
          here.set(id, String(volume));
          try {
            storage?.setItem(LOUD_KEY + id, String(volume));
          } catch {
            // It is full, so the next page opens at 100 %.
          }
        }
      }
    },
  };
};

const messageOf = (error: unknown, otherwise: string): string =>
  error instanceof Error ? error.message : otherwise;

/**
 * DJ mode on `createPlayer` of `@avoid.quest/media`. The mix says what should sound. What Radio
 * saves, and what its screens read, follows from that and from what the player says of it.
 */
export function createDecksOnPlayer({
  loadFile = extractFileMetadata,
  loadItem = loadPlatformItem,
  openPlayer,
  releaseFileUrl = revokeFileObjectUrl,
  resolveStream = resolveDjPlatformStreamUrl,
}: DecksOnPlayerOptions) {
  const addresses = createAddresses(resolveStream);
  const forms = createShown<Platform | null>(null);
  const screen = createScreen(addresses, releaseFileUrl);
  const loudFaders = createLoudFaders();
  const attempts = {
    "deck-a": new AbortController(),
    "deck-b": new AbortController(),
  };
  let open: ScopedValue<Player<DeckTrack>> | undefined;
  /** Of the saved session that the decks came from: a Reset makes another one. */
  let startedAt: number | undefined;

  const player = (): Player<DeckTrack> => {
    if (!open) {
      throw new Error("DJ mode isn't on.");
    }
    return open.value;
  };
  const editDeck = (
    deckId: DeckId,
    wish: DeckChannel | ((channel: DeckChannel) => DeckChannel)
  ): void => player().change((mix) => edit(mix, deckId, wish));

  const editInput = (
    deckId: DeckId,
    fields: Partial<DeviceInputMetadata>
  ): void =>
    editDeck(deckId, ({ queue }) => ({
      queue: queue && update(queue, (track) => withInput(track, fields)),
    }));

  // What a deck is asked for.

  /** The newest load of a deck. The one before it ends without a word. */
  const attempt = (deckId: DeckId): AbortSignal => {
    attempts[deckId].abort();
    attempts[deckId] = new AbortController();
    return attempts[deckId].signal;
  };
  const isPaused = (deckId: DeckId): boolean =>
    player().state.channels[deckId]?.paused !== false;

  /**
   * Puts a radio on a deck. What plays there goes on until the new one does, unless the new one is
   * to wait: then it is opened, so that Play starts at once.
   */
  const put = (deckId: DeckId, radio: Radio | null, waits = false): void => {
    screen.hold(localAudioUrls(radio));
    const mix = player().mix;
    editDeck(deckId, {
      ...sourceFields(radio, mix),
      ...(radio ? {} : { loop: false, playOn: true }),
    });
    if (radio && (waits || isPaused(deckId))) {
      player().pause(deckId);
    }
    forms.set(deckId, null);
  };
  const play = (deckId: DeckId): void => {
    // Why it doesn't is in the state, which `follow` tells.
    Effect.runFork(Effect.ignore(player().play(deckId)));
  };

  /** An input plays at once. What was there before comes back when it can't. */
  const loadInput = async (deckId: DeckId, radio: Radio): Promise<void> => {
    const { mix, time } = player();
    const before = mix.channels[deckId] ?? {};
    const startAt = time(deckId);
    const signal = attempt(deckId);
    editDeck(deckId, sourceFields(radio, mix));
    const track = current(
      player().mix.channels[deckId]?.queue ?? queueOf(radio)
    );
    const answer = await Effect.runPromise(
      Effect.result(player().play(deckId))
    );
    if (signal.aborted) {
      return;
    }
    if (Result.isSuccess(answer)) {
      forms.set(deckId, null);
      const channelCount = player().state.channels[deckId]?.inputChannels;
      if (channelCount) {
        editInput(deckId, { channelCount });
      }
      return;
    }
    const { failure } = answer;
    const metadata = radio.platformMetadata;
    const isShare =
      isDeviceInputMetadata(metadata) && metadata.capture === "display";
    // They closed the picker, or paused a microphone that wasn't open yet.
    const isOff = "code" in failure && failure.code === "AbortError";
    if (isOff && !isShare) {
      return;
    }
    const error = isOff
      ? new DisplayAudioError("Sharing was cancelled.", { cancelled: true })
      : addresses.reason(track, failure);
    editDeck(deckId, { queue: before.queue, startAt, to: before.to });
    if (isShare) {
      // Its form says so.
      throw error;
    }
    const { userMessage } = createPlaybackActionError({
      cause: error,
      channelId: deckId,
      mode: "dj",
      nextStep: "Try another one.",
      radio,
    });
    setDjError(userMessage, deckId);
  };

  /** One of the tracks that the deck has already, without starting its list anew. */
  const skipTrack = (deckId: DeckId, radio: Radio): boolean => {
    const queue = player().mix.channels[deckId]?.queue;
    const at = (other: Radio) => {
      const metadata = other.platformMetadata;
      return metadata && "tracks" in metadata
        ? metadata.currentTrackIndex
        : undefined;
    };
    const track = queue?.entries.find(
      (entry) => entry.radio.id === radio.id && at(entry.radio) === at(radio)
    );
    const moved = queue && track && skipTo(queue, track.id);
    if (at(radio) === undefined || !moved || Result.isFailure(moved)) {
      return false;
    }
    editDeck(deckId, { queue: moved.success });
    return true;
  };

  const failed = (
    deckId: DeckId,
    message: string,
    code: string,
    error?: unknown
  ): DjDeckLoadResult => {
    captureDjError(message, code, error, null, deckId);
    return { message, type: "failed" };
  };
  const LOADED: DjDeckLoadResult = { type: "loaded" };

  /** Loads files or an address, which takes a while, unless another load comes first. */
  const loadLater = async (
    deckId: DeckId,
    find: (signal: AbortSignal) => Promise<DjDeckLoadResult | Radio>,
    [code, otherwise]: readonly [code: string, otherwise: string],
    take = (radio: Radio): void => put(deckId, radio)
  ): Promise<DjDeckLoadResult> => {
    clearDjErrorSurface(deckId);
    const signal = attempt(deckId);
    try {
      const found = await find(signal);
      if ("type" in found) {
        return found;
      }
      if (signal.aborted) {
        for (const url of localAudioUrls(found)) {
          releaseFileUrl(url);
        }
      } else {
        take(found);
      }
      return LOADED;
    } catch (error) {
      return signal.aborted
        ? LOADED
        : failed(deckId, messageOf(error, otherwise), code, error);
    }
  };
  const findStatic =
    (deckId: DeckId, url: string) =>
    async (signal: AbortSignal): Promise<DjDeckLoadResult | Radio> => {
      const result = await loadItem(url, { signal });
      if (signal.aborted) {
        return LOADED;
      }
      if (!result.success) {
        return failed(deckId, result.error, result.code, result.cause);
      }
      return validatePlaybackStreamUrl(result.radio.streamUrl).ok
        ? result.radio
        : failed(
            deckId,
            "That address can't be played.",
            "DJ_INVALID_STREAM_URL"
          );
    };

  const load = async (
    deckId: DeckId,
    intent: DjDeckLoadIntent
  ): Promise<DjDeckLoadResult> => {
    switch (intent.type) {
      case "library": {
        const wanted = getDeckLibrarySourceIntent(intent.radio);
        if (wanted.type === "load") {
          return await load(deckId, wanted.source);
        }
        // Only a form opens: what the deck has goes on.
        attempt(deckId);
        forms.set(deckId, wanted.platform);
        return wanted;
      }
      case "device-input": {
        clearDjErrorSurface(deckId);
        await loadInput(deckId, deviceInput(deckId, intent));
        return LOADED;
      }
      case "file": {
        return await loadLater(
          deckId,
          async () => localFile(deckId, await loadFile(intent.file)),
          ["DJ_LOCAL_FILE_LOAD_FAILED", "Failed to load audio file"]
        );
      }
      case "files": {
        return await loadLater(
          deckId,
          (signal) =>
            loadLocalAudioPlaylist(
              intent.files,
              loadFile,
              () => !signal.aborted
            ),
          ["DJ_FOLDER_LOAD_FAILED", "Failed to load folder"],
          (radio) => {
            put(deckId, radio);
            editDeck(deckId, { playOn: true });
          }
        );
      }
      case "static-audio-url": {
        return await loadLater(
          deckId,
          findStatic(deckId, intent.url),
          ["DJ_STATIC_AUDIO_RESOLVE_FAILED", "Failed to resolve audio URL"],
          (radio) => put(deckId, radio, true)
        );
      }
      case "radio":
      case "track":
      case "track-url": {
        attempt(deckId);
        clearDjErrorSurface(deckId);
        const radio =
          intent.type === "track-url"
            ? { ...intent.radio, streamUrl: intent.streamUrl }
            : intent.radio;
        const isSkipped =
          intent.type === "track-url" && skipTrack(deckId, intent.radio);
        if (!isSkipped) {
          put(deckId, radio, intent.type !== "radio" && !intent.autoPlay);
        }
        if (radio && intent.type !== "radio" && intent.autoPlay) {
          play(deckId);
        }
        return LOADED;
      }
      default: {
        return intent satisfies never;
      }
    }
  };

  const reset = (deckId: DeckId): void => {
    editDeck(deckId, {
      ...filterFields(NO_FILTER),
      filter: 0,
      muted: false,
      pan: 0,
      speed: 1,
      volume: 1,
      wet: 1,
    });
    player().seek(deckId, 0);
  };
  const transport = (deckId: DeckId, intent: DjDeckTransportIntent): void => {
    switch (intent.type) {
      case "play": {
        play(deckId);
        break;
      }
      case "pause": {
        pressPause(player(), deckId);
        break;
      }
      case "toggle": {
        player().turn(`${deckId}:play`);
        break;
      }
      case "seek": {
        player().seek(deckId, intent.position);
        const queue = player().mix.channels[deckId]?.queue;
        refreshTrackProgress((queue && current(queue)?.id) ?? "");
        break;
      }
      case "reset": {
        reset(deckId);
        break;
      }
      default: {
        intent satisfies never;
      }
    }
  };

  const change = (deckId: DeckId, input: DjDeckChange): void => {
    const { mix, set } = player();
    switch (input.type) {
      case "autoplay": {
        set(`${deckId}:playOn`, input.enabled);
        break;
      }
      case "channel-filter": {
        set(`${deckId}:filter`, input.value);
        break;
      }
      case "cue": {
        // A key does nothing while there are no headphones.
        if (input.enabled !== undefined || mix.outputs?.cue?.deviceId) {
          const isOn = mix.channels[deckId]?.cue ?? false;
          set(`${deckId}:cue`, input.enabled ?? !isOn);
        }
        break;
      }
      case "device-channel-selection": {
        editInput(deckId, { channelSelection: input.selection });
        break;
      }
      case "effect": {
        const wanted = input.change;
        if (wanted.type === "set-dry-wet") {
          set(`${deckId}:wet`, wanted.value);
        } else {
          editDeck(deckId, (channel) => {
            const exact = channel.effects?.slice(
              0,
              channel.effects.length - effectsOf(channel).length
            );
            return {
              effects: [
                ...(exact ?? []),
                ...changeEffectTree(effectsOf(channel), wanted),
              ],
            };
          });
        }
        break;
      }
      case "effects-dry-wet": {
        set(`${deckId}:wet`, input.value);
        break;
      }
      case "filter": {
        editDeck(deckId, ({ effects }) => filterFields(input.filter, effects));
        break;
      }
      case "mute": {
        set(`${deckId}:muted`, input.muted);
        break;
      }
      case "pan": {
        set(`${deckId}:pan`, input.pan);
        break;
      }
      case "repeat": {
        set(`${deckId}:loop`, input.enabled);
        break;
      }
      case "speed": {
        set(`${deckId}:speed`, clampSpeed(input.speed));
        break;
      }
      case "volume": {
        set(`${deckId}:volume`, input.volume);
        break;
      }
      default: {
        input satisfies never;
      }
    }
  };

  // A knob's last move can come after DJ mode was left.
  const handleOf = (deckId: DeckId): DjDeckHandle => ({
    change: (input) => {
      if (open) {
        change(deckId, input);
      }
    },
    load: async (intent) => (open ? await load(deckId, intent) : LOADED),
    transport: async (intent) => {
      if (open) {
        transport(deckId, intent);
      }
    },
  });
  const handles = {
    "deck-a": handleOf("deck-a"),
    "deck-b": handleOf("deck-b"),
  };

  const decks: DjDeckModuleWithPendingTrack = {
    deactivate: () => close(),
    deck: (deckId: DeckId) => handles[deckId],
    pendingSource: {
      ...forms,
      cancel: (deckId: DeckId) => {
        forms.set(deckId, null);
        clearDjErrorSurface(deckId);
      },
      getSnapshot: (): DjDeckPendingSources => forms.getSnapshot(),
    },
    pendingTrack: screen.tracks,
  };

  const close = (): void => {
    open?.release();
    open = undefined;
    for (const deckId of DECKS) {
      attempts[deckId].abort();
      forms.set(deckId, null);
    }
    screen.close();
  };

  return {
    close,
    decks,
    /** Saves the decks as they are now, with where each song is, and keeps them for this tab. */
    keep: (): void => {
      if (open) {
        screen.follow(open.value);
        const desk = getDjSession();
        if (desk) {
          keepDesk({ ...desk, startedAt });
        }
      }
    },
    /** Opens the saved session. Nothing in it starts by itself. */
    open: (
      saved: PlaybackSessionRecord,
      settings: OutputRoutingSettings
    ): Player<DeckTrack> => {
      close();
      const session = keptDesk(saved);
      ({ startedAt } = saved);
      open = acquireScopedSync(
        openPlayer({
          mix: mixOf(
            {
              ...session,
              channels: session.channels.map((channel) => ({
                ...channel,
                volume: loudFaders.known(channel),
              })),
            },
            settings,
            screen.has
          ),
          nowPlaying: ({ mix }) =>
            shownTogether(DECKS.flatMap((id) => radioOn(mix, id) ?? [])),
          onChange: (now) => {
            loudFaders.note(now.mix);
            screen.follow(now);
          },
          resolve: addresses.resolve,
        })
      );
      for (const deckId of DECKS) {
        const file = session.channels.find(({ id }) => id === deckId)?.radio;
        if (file && !radioOn(open.value.mix, deckId)) {
          // It is from before: its address is gone, so the deck is empty.
          put(deckId, null);
          updatePlaybackChannel("dj", deckId, (draft) => {
            if (isSameRadio(draft.radio, file)) {
              draft.radio = null;
              draft.position = undefined;
            }
          });
        }
      }
      return open.value;
    },
    /** The speakers were set another way. */
    setOutputs: (settings: OutputRoutingSettings): void =>
      open?.value.change((mix) => withOutputs(mix, settings)),
  };
}

const withInput = (
  track: DeckTrack,
  fields: Partial<DeviceInputMetadata>
): DeckTrack => {
  const metadata = track.radio.platformMetadata;
  return isDeviceInputMetadata(metadata)
    ? {
        ...track,
        radio: {
          ...track.radio,
          platformMetadata: { ...metadata, ...fields },
        },
      }
    : track;
};
