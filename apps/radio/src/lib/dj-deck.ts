import { captureError } from "@avoid.quest/error";

import type {
  AudioErrorCode,
  AudioState,
  ChannelSelection,
  EffectConfig,
  EffectType,
  FilterConfig,
  Radio,
} from "@/lib/audio";
import { createDefaultEffectConfig } from "@/lib/audio";
import type { FileAudioMetadata } from "@/lib/audio/file-metadata";
import {
  extractFileMetadata,
  revokeFileObjectUrl,
} from "@/lib/audio/file-metadata";
import {
  loadLocalAudioPlaylist,
  localAudioUrls,
} from "@/lib/audio/local-audio-playlist";
import {
  isDisplayAudioCancel,
  requestDisplayAudio,
  stopCapturedAudio,
} from "@/lib/audio/playback/display-audio";
import type { StreamFormat } from "@/lib/audio/playback/stream-format";
import { validatePlaybackStreamUrl } from "@/lib/audio/playback/url-validation";
import { channelEffects } from "@/lib/channel-effects.js";
import type {
  ChannelEffects,
  ChannelEffectsChange,
} from "@/lib/channel-effects.js";
import {
  flushPlaybackSessionWrites,
  getPlaybackSessionPersistence,
} from "@/lib/collections/node-session-persistence";
import {
  getPlaybackChannel,
  updatePlaybackChannel,
} from "@/lib/collections/playback-sessions";
import type { PlaybackChannelRecord } from "@/lib/collections/playback-sessions";
import { getAudioSettings } from "@/lib/collections/settings";
import { startDeviceInput as startDeviceCapture } from "@/lib/device-input-playback";
import type { DeviceInputAudio } from "@/lib/device-input-playback";
import { findNextTrack } from "@/lib/dj-actions-playlist.js";
import { calculateDjCrossfadeVolumes } from "@/lib/dj-crossfade.js";
import type {
  DeckSourceLoadIntent,
  DeckSourceLoadResult,
} from "@/lib/dj-library-sources.js";
import { getDeckLibrarySourceIntent } from "@/lib/dj-library-sources.js";
import { resolveDjPlatformStreamUrl } from "@/lib/dj-platform-stream-port.js";
import type {
  PlatformStreamResolution,
  PlatformStreamResolutionInput,
} from "@/lib/dj-platform-stream-port.js";
import {
  captureDjError,
  clearDjErrorSurface,
  reportDjErrorSurface,
} from "@/lib/dj/dj-error-surface";
import { atTrack, findTrackIndex } from "@/lib/external-url/metadata-helpers";
import { getMixer } from "@/lib/hooks/use-dj-state";
import { getOutputRouting } from "@/lib/output-routing.js";
import type { OutputRouting } from "@/lib/output-routing.js";
import { loadPlatformItem } from "@/lib/platform-item-loader";
import {
  getRefreshRequest,
  lazyTrackRequest,
  refreshPlatformStream,
  withSpotifyTrackStream,
} from "@/lib/platform-stream-refresh";
import type { LazyTrackRequest } from "@/lib/platform-stream-refresh";
import type { Platform } from "@/lib/platform-types";
import {
  isDeviceInputMetadata,
  isFileMetadata,
  isSpotifyMetadata,
  isYouTubeMetadata,
} from "@/lib/platform-types";
import { getDefaultPlaybackActionContext } from "@/lib/playback-action-context";
import type { PlaybackActionContext } from "@/lib/playback-action-context";
import {
  createPlaybackActionError,
  toRuntimeAudioError,
} from "@/lib/playback-action-errors.js";
import {
  repeatAtEnd,
  seekSound,
  setPlaybackRate,
  streamFormatOf,
} from "@/lib/source-strip";
import { getDjError, setDjError } from "@/lib/stores/dj-runtime-store";
import {
  getPlaybackChannelRuntime,
  resetPlaybackChannelRuntime,
  setPlaybackChannelPeakLevel,
  setPlaybackChannelRuntime,
  setPlaybackChannelSoundId,
} from "@/lib/stores/playback-runtime-store";
import { generateId } from "@/lib/types";

import { refreshTrackProgress } from "./hooks/track-progress-state";

/** Whether a device source captures on load; a stream was already acquired. */
type CaptureOnLoad = boolean | MediaStream;

function isDisplayCapture(radio: Radio | null): boolean {
  const metadata = radio?.platformMetadata;
  return isDeviceInputMetadata(metadata) && metadata.capture === "display";
}

export type DeckId = "deck-a" | "deck-b";
export type DeckSide = "left" | "right";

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

export type DjDeckAudioChange =
  | { type: "channel-filter"; value: number }
  | { type: "filter"; filter: FilterConfig }
  | { type: "mute"; muted: boolean }
  | { type: "pan"; pan: number }
  | { type: "speed"; speed: number }
  | { type: "volume"; volume: number };

export type DjDeckAudioAdapter = {
  activate: (input: {
    deckId: DeckId;
    onMeter: (level: { left: number; right: number }) => void;
    onState: (state: AudioState) => void;
    radio: Radio;
    soundId: string;
  }) => () => void;
  applyStrip: (soundId: string, channel: PlaybackChannelRecord) => void;
  change: (soundId: string, change: DjDeckAudioChange) => void;
  getCueTap: (soundId: string) => AudioNode | null;
  getDeviceChannelCount: (soundId: string) => number | null;
  loadFile: (file: File) => Promise<FileAudioMetadata>;
  refresh: (
    soundId: string,
    streamUrl: string,
    position: number,
    streamFormat: StreamFormat
  ) => Promise<void>;
  releaseFileUrl: (url: string) => void;
  resume: () => Promise<void>;
  setDeviceChannelSelection: (
    soundId: string,
    selection: ChannelSelection
  ) => void;
  startDevice: DeviceInputAudio["startDevice"];
  transport: (
    soundId: string,
    intent:
      | { type: "pause" }
      | { type: "play"; volume: number }
      | { type: "seek"; position: number }
  ) => Promise<void>;
};

export type DjDeckPlatformAdapter = {
  loadItem: typeof loadPlatformItem;
  resolveStream: (
    input: PlatformStreamResolutionInput
  ) => Promise<PlatformStreamResolution | null>;
};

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

type DjDeckModuleWithPendingTrack = DjDeckModule & {
  pendingTrack: {
    getSnapshot: () => Readonly<Record<DeckId, string | null>>;
    subscribe: (listener: () => void) => () => void;
  };
};

type DjDeckModuleOptions = {
  audio: DjDeckAudioAdapter;
  context: PlaybackActionContext;
  effects: ChannelEffects;
  output: OutputRouting;
  platform: DjDeckPlatformAdapter;
};

type DjDeckSourceResult = Exclude<
  DjDeckLoadResult,
  { type: "pending-platform" }
>;

/** Where a source load reports a failure. */
type ReportSourceFailure = (
  message: string,
  code: string,
  error?: unknown
) => void;

type DeckRuntime = {
  bindingCleanup: (() => void) | null;
  cueRegistration: ReturnType<OutputRouting["registerCueDeck"]> | null;
  generation: number;
  loadGeneration: number;
  loadController: AbortController | null;
  playGeneration: number;
  stripRestored: boolean;
  streamRefresh: { generation: number; soundId: string } | null;
};

const sideForDeck = (deckId: DeckId): DeckSide =>
  deckId === "deck-a" ? "left" : "right";

function assertNever(value: never): never {
  throw new Error(`Unhandled DJ Deck operation: ${String(value)}`);
}

const soundIdFor = (deckId: DeckId, radio: Radio, generation: number): string =>
  `${sideForDeck(deckId)}_${radio.id}:${generation}`;

const effectsRef = (deckId: DeckId) => ({
  channelId: deckId,
  sessionId: "dj" as const,
});

function getLocalFileUrl(radio: Radio | null): string | null {
  const metadata = radio?.platformMetadata;
  return isFileMetadata(metadata) ? metadata.objectUrl : null;
}

function createLocalFileRadio(
  deckId: DeckId,
  metadata: FileAudioMetadata
): Radio {
  return {
    description: "Local File",
    enabled: true,
    id: `local-file-${sideForDeck(deckId)}-${Date.now()}`,
    name: metadata.displayName,
    platformMetadata: {
      itemType: "track",
      platform: "local-file",
      url: "",
      ...metadata,
    },
    streamUrl: metadata.objectUrl,
  };
}

/** Exported for the shared strip test; the module builds its own. */
export function createBrowserAudioAdapter(
  context: PlaybackActionContext
): DjDeckAudioAdapter {
  return {
    activate({ onMeter, onState, radio, soundId }) {
      context.audio.createSound(radio, soundId, "audio-graph");
      let stateCleanup: (() => void) | null = null;
      let meterCleanup: (() => void) | null = null;
      try {
        stateCleanup = context.audio.subscribe(soundId, onState);
        meterCleanup = context.audio.subscribeMeter(soundId, onMeter);
      } catch (error) {
        stateCleanup?.();
        meterCleanup?.();
        context.audio.cleanupSound(soundId);
        throw error;
      }
      return () => {
        stateCleanup?.();
        meterCleanup?.();
        context.audio.cleanupSound(soundId);
      };
    },
    applyStrip(soundId, channel) {
      if (channel.muted) {
        context.audio.muteSound(soundId);
      }
      if (channel.pan !== 0) {
        context.audio.setPan(soundId, channel.pan);
      }
      if (channel.speed !== 1) {
        setPlaybackRate(context.audio, soundId, channel.speed);
      }
      if (channel.channelFilter !== 0) {
        context.audio.setChannelFilter(soundId, channel.channelFilter);
      }
      if (channel.filter.enabled) {
        context.audio.updateFilter(soundId, channel.filter as FilterConfig);
      }
    },
    change(soundId, change) {
      // Pan and filters live on the sound's audio nodes, which exist only once
      // it has started playing; applyStrip sets the saved values then.
      const needsNodes =
        change.type === "pan" ||
        change.type === "channel-filter" ||
        change.type === "filter";
      if (needsNodes && !context.audio.getPostFaderNode(soundId)) {
        return;
      }
      switch (change.type) {
        case "channel-filter": {
          context.audio.setChannelFilter(soundId, change.value);
          break;
        }
        case "filter": {
          context.audio.updateFilter(soundId, change.filter);
          break;
        }
        case "mute": {
          if (change.muted) {
            context.audio.muteSound(soundId);
          } else {
            context.audio.unmuteSound(soundId);
          }
          break;
        }
        case "pan": {
          context.audio.setPan(soundId, change.pan);
          break;
        }
        case "speed": {
          setPlaybackRate(context.audio, soundId, change.speed);
          break;
        }
        case "volume": {
          context.audioEngine.volume.setChannelVolume(soundId, change.volume);
          break;
        }
        default: {
          const exhaustive: never = change;
          return exhaustive;
        }
      }
    },
    getCueTap: (soundId) => context.audio.getPreFaderNode(soundId),
    getDeviceChannelCount: (soundId) =>
      context.audio.getDeviceSource(soundId)?.isActive
        ? (context.audio.getDeviceSource(soundId)?.channelCount ?? null)
        : null,
    loadFile: extractFileMetadata,
    refresh: (soundId, streamUrl, position, streamFormat) =>
      context.audioEngine.playback.refreshStreamUrl(
        soundId,
        streamUrl,
        position,
        streamFormat
      ),
    releaseFileUrl: revokeFileObjectUrl,
    resume: context.resumeAudioContext,
    setDeviceChannelSelection: (soundId, selection) =>
      context.audio.setDeviceChannelSelection(soundId, selection),
    startDevice: (soundId, deviceId, constraints, channelSelection) =>
      context.audio.playDeviceSound(
        soundId,
        deviceId,
        constraints,
        channelSelection
      ),
    async transport(soundId, intent) {
      switch (intent.type) {
        case "pause": {
          context.audioEngine.playback.pause(soundId);
          return;
        }
        case "play": {
          await context.audioEngine.playback.play(soundId, intent.volume);
          return;
        }
        case "seek": {
          seekSound(context.audioEngine.playback, soundId, intent.position);
          return;
        }
        default: {
          const exhaustive: never = intent;
          return exhaustive;
        }
      }
    },
  };
}

const productionPlatform: DjDeckPlatformAdapter = {
  loadItem: loadPlatformItem,
  resolveStream: resolveDjPlatformStreamUrl,
};

function reportEffectsError(error: unknown): void {
  captureError(error, { operation: "restoreDjEffects", surface: "ui" });
}

const HEADPHONES_UNPLUGGED =
  "The headphones were unplugged. CUE comes back when you plug them in.";

function reportOutputError(error: unknown, deckId: DeckId): void {
  if (
    error instanceof ReferenceError &&
    error.message.includes("AudioContext is not defined")
  ) {
    return;
  }
  console.warn("[DjDeck] Could not restore CUE output", error);
  reportDjErrorSurface(
    error instanceof Error ? error.message : "Failed to restore CUE output",
    "DJ_OUTPUT_ROUTER_ERROR",
    error,
    null,
    deckId
  );
}

const LAZY_TRACK_FAILURES = {
  spotify: [
    "Failed to match Spotify track on YouTube",
    "DJ_SPOTIFY_RESOLVE_FAILED",
  ],
  youtube: ["Failed to resolve YouTube stream", "DJ_YOUTUBE_RESOLVE_FAILED"],
} as const satisfies Record<
  LazyTrackRequest["platform"],
  readonly [string, string]
>;

/**
 * Keeps a lazy track's resolved URL, and a Spotify track's match, on the
 * track, so the next track after it is found and an expired stream renews.
 */
function keepLazyTrackStream(
  radio: Radio,
  request: LazyTrackRequest,
  resolved: PlatformStreamResolution
): void {
  const metadata = radio.platformMetadata;
  if (request.platform === "spotify") {
    if (!isSpotifyMetadata(metadata)) {
      return;
    }
    radio.platformMetadata = withSpotifyTrackStream(
      metadata,
      request.spotifyId,
      resolved
    );
    return;
  }
  const track = isYouTubeMetadata(metadata)
    ? metadata.tracks?.[findTrackIndex(metadata, `yt:${request.videoId}`)]
    : undefined;
  if (track) {
    track.streamUrl = resolved.streamUrl;
  }
}

export function createDjDeckModule(
  options: DjDeckModuleOptions
): DjDeckModuleWithPendingTrack {
  const releasedFileUrls = new Set<string>();
  let outputErrorCleanup: (() => void) | null = null;
  const subscribeToOutputErrors = (): void => {
    if (outputErrorCleanup) {
      return;
    }
    const stopErrors = options.output.subscribeErrors((error) => {
      reportDjErrorSurface(error.message, "DJ_OUTPUT_ROUTER_ERROR", error);
    });
    const stopUnplugged = options.output.subscribeUnplugged((unplugged) => {
      if (unplugged) {
        setDjError(HEADPHONES_UNPLUGGED);
      } else if (getDjError() === HEADPHONES_UNPLUGGED) {
        setDjError(null);
      }
    });
    outputErrorCleanup = () => {
      stopErrors();
      stopUnplugged();
    };
  };
  let pendingSources: DjDeckPendingSources = {
    "deck-a": null,
    "deck-b": null,
  };
  const pendingSourceListeners = new Set<() => void>();
  const setPendingSource = (
    deckId: DeckId,
    platform: Platform | null
  ): void => {
    if (pendingSources[deckId] === platform) {
      return;
    }
    pendingSources = { ...pendingSources, [deckId]: platform };
    for (const listener of pendingSourceListeners) {
      listener();
    }
  };
  const pendingSource: DjDeckModule["pendingSource"] = {
    cancel: (deckId) => setPendingSource(deckId, null),
    getSnapshot: () => pendingSources,
    subscribe(listener) {
      pendingSourceListeners.add(listener);
      return () => pendingSourceListeners.delete(listener);
    },
  };
  let pendingTracks: Readonly<Record<DeckId, string | null>> = {
    "deck-a": null,
    "deck-b": null,
  };
  const pendingTrackListeners = new Set<() => void>();
  const setPendingTrack = (deckId: DeckId, url: string | null) => {
    if (pendingTracks[deckId] === url) {
      return;
    }
    pendingTracks = { ...pendingTracks, [deckId]: url };
    for (const listener of pendingTrackListeners) {
      listener();
    }
  };
  const pendingTrack: DjDeckModuleWithPendingTrack["pendingTrack"] = {
    getSnapshot: () => pendingTracks,
    subscribe(listener) {
      pendingTrackListeners.add(listener);
      return () => pendingTrackListeners.delete(listener);
    },
  };
  const runtimes: Record<DeckId, DeckRuntime> = {
    "deck-a": {
      bindingCleanup: null,
      cueRegistration: null,
      generation: 0,
      loadController: null,
      loadGeneration: 0,
      playGeneration: 0,
      streamRefresh: null,
      stripRestored: false,
    },
    "deck-b": {
      bindingCleanup: null,
      cueRegistration: null,
      generation: 0,
      loadController: null,
      loadGeneration: 0,
      playGeneration: 0,
      streamRefresh: null,
      stripRestored: false,
    },
  };

  const deactivateDeck = (deckId: DeckId): void => {
    const runtime = runtimes[deckId];
    runtime.bindingCleanup?.();
    runtime.bindingCleanup = null;
    runtime.cueRegistration?.replaceTap(null);
    runtime.stripRestored = false;
    runtime.streamRefresh = null;
    options.effects.unbind(effectsRef(deckId));
    resetPlaybackChannelRuntime(deckId);
  };

  const beginGeneration = (deckId: DeckId): number => {
    const runtime = runtimes[deckId];
    runtime.generation += 1;
    runtime.playGeneration += 1;
    return runtime.generation;
  };

  const isCurrent = (deckId: DeckId, generation: number): boolean =>
    runtimes[deckId].generation === generation;

  const beginLoad = (deckId: DeckId): number => {
    const runtime = runtimes[deckId];
    runtime.loadController?.abort();
    runtime.loadController = new AbortController();
    setPendingTrack(deckId, null);
    runtime.loadGeneration += 1;
    return runtime.loadGeneration;
  };

  const isLoadCurrent = (deckId: DeckId, generation: number): boolean =>
    runtimes[deckId].loadGeneration === generation;

  const beginSourceLoad = (deckId: DeckId): number => {
    const loadGeneration = beginLoad(deckId);
    // Only a real source load supersedes playback and stream recovery; an
    // opened placeholder form leaves the current source to keep recovering.
    runtimes[deckId].playGeneration += 1;
    clearDjErrorSurface(deckId);
    return loadGeneration;
  };

  const reportFailure = (
    deckId: DeckId,
    fallbackMessage: string,
    error: unknown,
    radio = getPlaybackChannel("dj", deckId)?.radio ?? null,
    playbackCode: AudioErrorCode = "PLAY_ERROR"
  ): void => {
    const playbackError = createPlaybackActionError({
      cause: error,
      channelId: deckId,
      code: playbackCode,
      fallbackMessage,
      mode: "dj",
      radio: radio ?? undefined,
    });
    options.context.reportError(playbackError);
    setDjError(playbackError.userMessage, deckId);
  };

  /**
   * The gain a Deck should start at: its own volume scaled by the crossfader,
   * so a Deck on the muted side stays silent while it buffers.
   */
  const mixedVolume = (deckId: DeckId): number => {
    const left = getPlaybackChannel("dj", "deck-a");
    const right = getPlaybackChannel("dj", "deck-b");
    const own = deckId === "deck-a" ? left : right;
    const volume = own?.volume ?? 1;
    const mixer = getMixer();
    if (!mixer) {
      return volume;
    }
    const [leftVolume, rightVolume] = calculateDjCrossfadeVolumes(
      mixer.crossfadePosition,
      left?.volume ?? 1,
      right?.volume ?? 1
    );
    return deckId === "deck-a" ? leftVolume : rightVolume;
  };

  const applyCrossfade = (): void => {
    const left = getPlaybackChannel("dj", "deck-a");
    const right = getPlaybackChannel("dj", "deck-b");
    const mixer = getMixer();
    if (!(left && right && mixer)) {
      return;
    }
    const [leftVolume, rightVolume] = calculateDjCrossfadeVolumes(
      mixer.crossfadePosition,
      left.volume,
      right.volume
    );
    const leftSoundId = getPlaybackChannelRuntime("deck-a").soundId;
    const rightSoundId = getPlaybackChannelRuntime("deck-b").soundId;
    if (leftSoundId) {
      options.audio.change(leftSoundId, {
        type: "volume",
        volume: leftVolume,
      });
    }
    if (rightSoundId) {
      options.audio.change(rightSoundId, {
        type: "volume",
        volume: rightVolume,
      });
    }
  };

  const restorePlayableState = (
    deckId: DeckId,
    generation: number,
    soundId: string
  ): void => {
    if (!isCurrent(deckId, generation)) {
      return;
    }
    const runtime = runtimes[deckId];
    const channel = getPlaybackChannel("dj", deckId);
    if (!channel) {
      return;
    }
    if (!runtime.stripRestored) {
      runtime.stripRestored = true;
      try {
        options.audio.applyStrip(soundId, channel);
      } catch (error) {
        console.warn("[DjDeck] Could not restore channel strip", error);
      }
      options.output
        .applySettings()
        .catch((error) => reportOutputError(error, deckId));
    }
    const tap = options.audio.getCueTap(soundId);
    if (!tap) {
      return;
    }
    try {
      if (runtime.cueRegistration) {
        runtime.cueRegistration.replaceTap(tap);
        runtime.cueRegistration.setEnabled(channel.cueEnabled);
      } else {
        runtime.cueRegistration = options.output.registerCueDeck(
          deckId,
          tap,
          channel.cueEnabled
        );
      }
    } catch (error) {
      reportOutputError(error, deckId);
    }
  };

  const handleAudioState = (
    deckId: DeckId,
    generation: number,
    soundId: string,
    state: AudioState
  ): void => {
    if (!isCurrent(deckId, generation)) {
      return;
    }
    const radio = getPlaybackChannel("dj", deckId)?.radio ?? null;
    setPlaybackChannelRuntime(deckId, () => ({
      error: state.error
        ? toRuntimeAudioError(state.error, state.error.code)
        : null,
      isBuffering: state.isBuffering,
      isLoading: state.isLoading,
      isPlaying: state.isPlaying,
      soundId,
    }));
    if (state.isPlaying && !state.isLoading) {
      restorePlayableState(deckId, generation, soundId);
    }
    const runtime = runtimes[deckId];
    if (
      state.error?.code === "STREAM_FETCH_FAILED" &&
      state.error.recoveryPending &&
      runtime.streamRefresh?.generation === generation &&
      runtime.streamRefresh.soundId === soundId
    ) {
      return;
    }
    if (
      state.error?.code === "STREAM_INTERRUPTED" &&
      radio &&
      getRefreshRequest(radio)
    ) {
      refreshInterruptedStream(
        deckId,
        generation,
        soundId,
        radio,
        state.error.position ?? 0
      ).catch((error) =>
        captureError(error, { operation: "refreshDjStream", surface: "ui" })
      );
      return;
    }
    if (state.error?.message && !state.error.duringStart) {
      reportFailure(
        deckId,
        state.error.message,
        state.error.cause ?? new Error(state.error.message),
        radio,
        state.error.code
      );
    }
    if (state.hasEnded) {
      continueAfterEnd(deckId, generation, soundId).catch((error) =>
        captureError(error, { operation: "continueDjTrack", surface: "ui" })
      );
    }
  };

  const startDeviceInput = async (
    deckId: DeckId,
    generation: number,
    soundId: string,
    metadata: Extract<
      NonNullable<Radio["platformMetadata"]>,
      { platform: "device-input" }
    >,
    stream?: MediaStream
  ): Promise<void> => {
    const { playGeneration } = runtimes[deckId];
    // Seed the fader before the capture can reach the output.
    applyCrossfade();
    // The same start Node mode's Audio input lanes use.
    const channelCount = await startDeviceCapture(
      options.audio,
      soundId,
      stream ? { ...metadata, stream } : metadata,
      () =>
        isCurrent(deckId, generation) &&
        runtimes[deckId].playGeneration === playGeneration,
      (isLoading) => setPlaybackChannelRuntime(deckId, () => ({ isLoading }))
    );
    if (channelCount === null) {
      return;
    }
    updatePlaybackChannel("dj", deckId, (draft) => {
      const current = draft.radio?.platformMetadata;
      if (isDeviceInputMetadata(current)) {
        current.channelCount = channelCount;
      }
    });
  };

  const finishSourceActivation = async (
    deckId: DeckId,
    generation: number,
    soundId: string,
    radio: Radio,
    wasPlaying: boolean,
    captureOnLoad: CaptureOnLoad
  ): Promise<void> => {
    const metadata = radio.platformMetadata;
    if (isDeviceInputMetadata(metadata)) {
      if (captureOnLoad === false) {
        return;
      }
      await startDeviceInput(
        deckId,
        generation,
        soundId,
        metadata,
        captureOnLoad === true ? undefined : captureOnLoad
      );
      if (isCurrent(deckId, generation)) {
        applyCrossfade();
      }
      return;
    }
    if (!wasPlaying) {
      return;
    }
    await options.audio.transport(soundId, {
      type: "play",
      volume: mixedVolume(deckId),
    });
    applyCrossfade();
  };

  const releaseFileUrl = (url: string): void => {
    if (releasedFileUrls.has(url)) {
      return;
    }
    releasedFileUrls.add(url);
    options.audio.releaseFileUrl(url);
  };

  const releaseReplacedFile = (
    previous: Radio | null,
    radio: Radio | null
  ): void => {
    const retained = new Set(localAudioUrls(radio));
    for (const url of localAudioUrls(previous)) {
      if (!retained.has(url)) {
        releaseFileUrl(url);
      }
    }
  };

  const resetEffects = async (deckId: DeckId): Promise<void> => {
    await Promise.all([
      options.effects
        .change(effectsRef(deckId), { tree: [], type: "replace" })
        .catch(reportEffectsError),
      options.effects
        .change(effectsRef(deckId), { type: "set-dry-wet", value: 1 })
        .catch(reportEffectsError),
    ]);
  };

  /** Eject: drop the source but keep effects and channel settings. */
  const clearPersistedSource = (deckId: DeckId): void => {
    updatePlaybackChannel("dj", deckId, (draft) => {
      draft.radio = null;
      draft.repeat = false;
      draft.autoplay = true;
    });
  };

  const resetPersistedState = async (
    deckId: DeckId,
    clearSource: boolean
  ): Promise<void> => {
    updatePlaybackChannel("dj", deckId, (draft) => {
      Object.assign(draft, {
        channelFilter: 0,
        filter: {
          enabled: false,
          frequency: 1000,
          gain: 0,
          Q: 1,
          type: "lowpass",
        },
        muted: false,
        pan: 0,
        speed: 1,
        volume: 1,
      });
      if (clearSource) {
        draft.radio = null;
        draft.repeat = false;
        draft.autoplay = true;
      }
    });
    await resetEffects(deckId);
  };

  const rollbackSource = (
    deckId: DeckId,
    previous: Radio | null,
    radio: Radio,
    error: unknown
  ): void => {
    deactivateDeck(deckId);
    updatePlaybackChannel("dj", deckId, (draft) => {
      draft.radio = null;
    });
    releaseReplacedFile(previous, null);
    reportFailure(deckId, `Failed to load ${deckId}`, error, radio);
  };

  /**
   * Put `radio` on the Deck. A source that commits closes the Deck's open
   * source form; one that is superseded or fails leaves it open.
   */
  const commitRadio = async (
    deckId: DeckId,
    loadGeneration: number,
    radio: Radio | null,
    playbackPolicy: "paused" | "preserve" = "preserve",
    captureOnLoad: CaptureOnLoad = true
  ): Promise<void> => {
    // A pre-acquired capture the Deck did not adopt must not keep sharing.
    // Stopping one the Deck already released is a no-op.
    const releaseCapture = () => {
      if (typeof captureOnLoad === "object") {
        stopCapturedAudio(captureOnLoad);
      }
    };
    if (!isLoadCurrent(deckId, loadGeneration)) {
      releaseCapture();
      return;
    }
    const generation = beginGeneration(deckId);
    const previous = getPlaybackChannel("dj", deckId)?.radio ?? null;
    const wasPlaying =
      playbackPolicy === "preserve" &&
      getPlaybackChannelRuntime(deckId).isPlaying;
    deactivateDeck(deckId);
    if (!radio) {
      clearPersistedSource(deckId);
      releaseReplacedFile(previous, null);
      setPendingSource(deckId, null);
      return;
    }
    const soundId = soundIdFor(deckId, radio, generation);
    let activationCleanup: (() => void) | null = null;
    try {
      activationCleanup = options.audio.activate({
        deckId,
        onMeter: (level) => setPlaybackChannelPeakLevel(deckId, level),
        onState: (state) =>
          handleAudioState(deckId, generation, soundId, state),
        radio,
        soundId,
      });
      if (!isCurrent(deckId, generation)) {
        activationCleanup();
        releaseCapture();
        return;
      }
      runtimes[deckId].bindingCleanup = activationCleanup;
      updatePlaybackChannel("dj", deckId, (draft) => {
        draft.radio = radio;
      });
      setPlaybackChannelSoundId(deckId, soundId);
      options.effects
        .bind(effectsRef(deckId), soundId)
        .catch(reportEffectsError);
      await finishSourceActivation(
        deckId,
        generation,
        soundId,
        radio,
        wasPlaying,
        captureOnLoad
      );
      if (!isCurrent(deckId, generation)) {
        activationCleanup();
        releaseCapture();
        releaseReplacedFile(previous, radio);
        return;
      }
      releaseReplacedFile(previous, radio);
      if (isLoadCurrent(deckId, loadGeneration)) {
        setPendingSource(deckId, null);
      }
    } catch (error) {
      releaseCapture();
      if (!isCurrent(deckId, generation)) {
        activationCleanup?.();
        releaseReplacedFile(previous, radio);
        return;
      }
      rollbackSource(deckId, previous, radio, error);
    }
  };

  const surfaceSourceFailure =
    (deckId: DeckId, radio: Radio | null): ReportSourceFailure =>
    (message, code, error) =>
      reportDjErrorSurface(message, code, error, radio, deckId);

  /** Resolves a lazy `yt:` or `spotify:track:` track for this load. */
  const resolveLazyTrack = async (
    deckId: DeckId,
    loadGeneration: number,
    radio: Radio,
    request: LazyTrackRequest,
    onFailure: ReportSourceFailure
  ): Promise<PlatformStreamResolution | null> => {
    const [failureMessage, failureCode] = LAZY_TRACK_FAILURES[request.platform];
    const reportLazyFailure = (error?: unknown) =>
      onFailure(failureMessage, failureCode, error);
    let resolved: PlatformStreamResolution | null = null;
    try {
      resolved = await options.platform.resolveStream({
        ...request,
        radio,
        reason: "initial-load",
        signal: runtimes[deckId].loadController?.signal,
      });
    } catch (error) {
      if (isLoadCurrent(deckId, loadGeneration)) {
        reportLazyFailure(error);
      }
      return null;
    }
    if (!(isLoadCurrent(deckId, loadGeneration) && resolved)) {
      if (isLoadCurrent(deckId, loadGeneration)) {
        reportLazyFailure();
      }
      return null;
    }
    keepLazyTrackStream(radio, request, resolved);
    return {
      streamFormat: resolved.streamFormat,
      streamUrl: resolved.streamUrl,
    };
  };

  const resolveTrack = async (
    deckId: DeckId,
    loadGeneration: number,
    radio: Radio,
    sourceUrl: string,
    onFailure = surfaceSourceFailure(deckId, radio)
  ): Promise<PlatformStreamResolution | null> => {
    const request = lazyTrackRequest(sourceUrl);
    const resolved = request
      ? await resolveLazyTrack(
          deckId,
          loadGeneration,
          radio,
          request,
          onFailure
        )
      : {
          streamFormat: streamFormatOf(radio, sourceUrl),
          streamUrl: sourceUrl,
        };
    if (!resolved) {
      return null;
    }
    const validation = validatePlaybackStreamUrl(resolved.streamUrl);
    if (!validation.ok) {
      onFailure("Invalid stream URL", "DJ_INVALID_STREAM_URL");
      return null;
    }
    return { ...resolved, streamUrl: validation.normalizedUrl };
  };

  const play = async (deckId: DeckId): Promise<void> => {
    const runtime = getPlaybackChannelRuntime(deckId);
    const channel = getPlaybackChannel("dj", deckId);
    if (!(runtime.soundId && channel?.radio) || runtime.isPlaying) {
      return;
    }
    const { generation } = runtimes[deckId];
    runtimes[deckId].playGeneration += 1;
    const { playGeneration } = runtimes[deckId];
    const { radio } = channel;
    const { soundId } = runtime;
    const stillCurrent = () =>
      isCurrent(deckId, generation) &&
      runtimes[deckId].playGeneration === playGeneration &&
      getPlaybackChannelRuntime(deckId).soundId === soundId &&
      getPlaybackChannel("dj", deckId)?.radio?.streamUrl === radio.streamUrl;
    try {
      if (
        isDeviceInputMetadata(radio.platformMetadata) &&
        options.audio.getDeviceChannelCount(soundId) === null
      ) {
        await startDeviceInput(
          deckId,
          generation,
          soundId,
          radio.platformMetadata
        );
      }
      await options.audio.resume();
      if (!stillCurrent()) {
        return;
      }
      await options.audio.transport(soundId, {
        type: "play",
        volume: mixedVolume(deckId),
      });
      if (!stillCurrent()) {
        return;
      }
      clearDjErrorSurface(deckId);
      applyCrossfade();
    } catch (error) {
      if (stillCurrent() && !isDisplayAudioCancel(error)) {
        reportFailure(deckId, `Failed to play ${deckId}`, error, radio);
      }
    }
  };

  const pause = async (deckId: DeckId): Promise<void> => {
    runtimes[deckId].playGeneration += 1;
    const { soundId } = getPlaybackChannelRuntime(deckId);
    if (soundId) {
      await options.audio.transport(soundId, { type: "pause" });
    }
  };

  async function refreshInterruptedStream(
    deckId: DeckId,
    generation: number,
    soundId: string,
    radio: Radio,
    position: number
  ): Promise<void> {
    const runtime = runtimes[deckId];
    if (runtime.streamRefresh) {
      return;
    }
    const { playGeneration } = runtime;
    const refresh = { generation, soundId };
    runtime.streamRefresh = refresh;
    try {
      await refreshPlatformStream(radio, soundId, position, {
        isCurrent: () =>
          isCurrent(deckId, generation) &&
          runtime.playGeneration === playGeneration &&
          getPlaybackChannelRuntime(deckId).soundId === soundId,
        onFailed: (request, error) =>
          reportFailure(deckId, request.failureMessage, error, radio),
        onRefreshed: () => {
          setPlaybackChannelRuntime(deckId, () => ({ error: null }));
          clearDjErrorSurface(deckId);
          applyCrossfade();
        },
        onUnresolved: (request) =>
          reportDjErrorSurface(
            request.failureMessage,
            request.failureCode,
            undefined,
            radio,
            deckId
          ),
        refresh: options.audio.refresh,
        resolveStream: options.platform.resolveStream,
      });
    } finally {
      if (runtime.streamRefresh === refresh) {
        runtime.streamRefresh = null;
      }
    }
  }

  const isContinuationCurrent = (
    deckId: DeckId,
    generation: number,
    soundId: string
  ): boolean =>
    isCurrent(deckId, generation) &&
    getPlaybackChannelRuntime(deckId).soundId === soundId;

  async function repeatAfterEnd(
    deckId: DeckId,
    generation: number,
    soundId: string,
    radio: Radio
  ): Promise<void> {
    runtimes[deckId].stripRestored = false;
    try {
      const repeated = await repeatAtEnd({
        isCurrent: () => isContinuationCurrent(deckId, generation, soundId),
        play: () =>
          options.audio.transport(soundId, {
            type: "play",
            volume: mixedVolume(deckId),
          }),
        seek: () =>
          options.audio.transport(soundId, { position: 0, type: "seek" }),
      });
      if (repeated) {
        applyCrossfade();
      }
    } catch (error) {
      if (isContinuationCurrent(deckId, generation, soundId)) {
        reportFailure(deckId, "Failed to repeat track", error, radio);
      }
    }
  }

  async function continueAfterEnd(
    deckId: DeckId,
    generation: number,
    soundId: string
  ): Promise<void> {
    const channel = getPlaybackChannel("dj", deckId);
    if (!(
      channel?.radio && isContinuationCurrent(deckId, generation, soundId)
    )) {
      return;
    }
    if (channel.repeat) {
      await repeatAfterEnd(deckId, generation, soundId, channel.radio);
      return;
    }
    if (!channel.autoplay) {
      return;
    }
    const next = findNextTrack(channel.radio);
    if (!next) {
      return;
    }
    try {
      await load(deckId, {
        autoPlay: true,
        radio: atTrack(channel.radio, next.trackIndex),
        streamUrl: next.streamUrl,
        type: "track-url",
      });
    } catch (error) {
      reportFailure(deckId, "Failed to load next track", error, channel.radio);
    }
  }

  const loaded = (): DeckSourceLoadResult => ({ type: "loaded" });

  async function loadLibraryIntent(
    deckId: DeckId,
    radio: Radio
  ): Promise<DjDeckLoadResult> {
    const intent = getDeckLibrarySourceIntent(radio);
    if (intent.type === "pending-platform") {
      beginLoad(deckId);
      setPendingSource(deckId, intent.platform);
      return intent;
    }
    return await loadSource(deckId, intent.source);
  }

  async function loadDeviceIntent(
    deckId: DeckId,
    loadGeneration: number,
    intent: Extract<DjDeckLoadIntent, { type: "device-input" }>
  ): Promise<DeckSourceLoadResult> {
    const side = sideForDeck(deckId);
    // Open the picker before replacing the Deck, while the gesture is active,
    // so a cancelled or audio-less share leaves the current source in place.
    const stream =
      intent.capture === "display" ? await requestDisplayAudio() : undefined;
    await commitRadio(
      deckId,
      loadGeneration,
      {
        description: intent.capture
          ? "Shared tab audio"
          : "Device input (mic/line-in)",
        enabled: true,
        id: `device-input-${side}`,
        name: intent.deviceLabel,
        platformMetadata: {
          ...(intent.capture
            ? { capture: intent.capture, sourceUrl: intent.sourceUrl }
            : {}),
          channelCount: 2,
          channelSelection: { left: 0, right: 1 },
          deviceId: intent.deviceId,
          deviceLabel: intent.deviceLabel,
          itemType: "track",
          platform: "device-input",
          url: "",
        },
        streamUrl: "",
      },
      "preserve",
      stream ?? true
    );
    return loaded();
  }

  /** A file the Deck could not load, for its form to show. */
  const fileLoadFailed = (
    deckId: DeckId,
    message: string,
    code: string,
    error?: unknown
  ): DjDeckSourceResult => {
    captureDjError(message, code, error, null, deckId);
    return { message, type: "failed" };
  };

  /**
   * A current load that left the Deck empty failed to activate; commitRadio
   * already reported it, so only tell the form.
   */
  const activationFailed = (
    deckId: DeckId,
    loadGeneration: number
  ): DjDeckSourceResult | null =>
    isLoadCurrent(deckId, loadGeneration) &&
    !getPlaybackChannel("dj", deckId)?.radio
      ? { message: "the deck couldn't play it", type: "failed" }
      : null;

  async function loadFileIntent(
    deckId: DeckId,
    loadGeneration: number,
    file: File
  ): Promise<DjDeckSourceResult> {
    let unownedUrl: string | null = null;
    try {
      const metadata = await options.audio.loadFile(file);
      unownedUrl = metadata.objectUrl;
      if (!isLoadCurrent(deckId, loadGeneration)) {
        return loaded();
      }
      await commitRadio(
        deckId,
        loadGeneration,
        createLocalFileRadio(deckId, metadata)
      );
      if (
        getLocalFileUrl(getPlaybackChannel("dj", deckId)?.radio ?? null) ===
        metadata.objectUrl
      ) {
        unownedUrl = null;
      }
      return activationFailed(deckId, loadGeneration) ?? loaded();
    } catch (error) {
      if (isLoadCurrent(deckId, loadGeneration)) {
        return fileLoadFailed(
          deckId,
          error instanceof Error ? error.message : "Failed to load audio file",
          "DJ_LOCAL_FILE_LOAD_FAILED",
          error
        );
      }
    } finally {
      if (unownedUrl) {
        releaseFileUrl(unownedUrl);
      }
    }
    return loaded();
  }

  async function loadFilesIntent(
    deckId: DeckId,
    loadGeneration: number,
    files: readonly File[]
  ): Promise<DjDeckSourceResult> {
    let radio: Radio | null = null;
    try {
      radio = await loadLocalAudioPlaylist(files, options.audio.loadFile, () =>
        isLoadCurrent(deckId, loadGeneration)
      );
      if (!isLoadCurrent(deckId, loadGeneration)) {
        return loaded();
      }
      await commitRadio(deckId, loadGeneration, radio);
      const failed = activationFailed(deckId, loadGeneration);
      if (failed) {
        return failed;
      }
      if (isLoadCurrent(deckId, loadGeneration)) {
        updatePlaybackChannel("dj", deckId, (draft) => {
          draft.autoplay = true;
        });
      }
      return loaded();
    } catch (error) {
      return isLoadCurrent(deckId, loadGeneration)
        ? fileLoadFailed(
            deckId,
            error instanceof Error ? error.message : "Failed to load folder",
            "DJ_FOLDER_LOAD_FAILED",
            error
          )
        : loaded();
    } finally {
      releaseUnownedFolderUrls(deckId, radio);
    }
  }

  /** Releases a picked folder's URLs unless the Deck now plays them. */
  function releaseUnownedFolderUrls(deckId: DeckId, radio: Radio | null) {
    const owned = new Set(
      localAudioUrls(getPlaybackChannel("dj", deckId)?.radio)
    );
    for (const url of localAudioUrls(radio)) {
      if (!owned.has(url)) {
        releaseFileUrl(url);
      }
    }
  }

  async function pausePlayingSource(deckId: DeckId): Promise<void> {
    if (getPlaybackChannelRuntime(deckId).isPlaying) {
      await pause(deckId);
    }
  }

  /** Resolve a remote file link to a playable Radio, or say why it can't. */
  async function resolveStaticUrl(
    deckId: DeckId,
    loadGeneration: number,
    url: string
  ): Promise<{ radio: Radio; type: "resolved" } | DjDeckSourceResult> {
    const result = await options.platform.loadItem(url, {
      signal: runtimes[deckId].loadController?.signal,
    });
    if (!isLoadCurrent(deckId, loadGeneration)) {
      return loaded();
    }
    if (!result.success) {
      return fileLoadFailed(deckId, result.error, result.code, result.cause);
    }
    const failures: Parameters<ReportSourceFailure>[] = [];
    const resolved = await resolveTrack(
      deckId,
      loadGeneration,
      result.radio,
      result.radio.streamUrl,
      (...reported) => failures.push(reported)
    );
    const [failure] = failures;
    if (!isLoadCurrent(deckId, loadGeneration)) {
      return loaded();
    }
    if (!resolved) {
      return failure ? fileLoadFailed(deckId, ...failure) : loaded();
    }
    return { radio: { ...result.radio, ...resolved }, type: "resolved" };
  }

  async function loadStaticUrlIntent(
    deckId: DeckId,
    loadGeneration: number,
    url: string
  ): Promise<DjDeckSourceResult> {
    try {
      const resolution = await resolveStaticUrl(deckId, loadGeneration, url);
      if (resolution.type !== "resolved") {
        return resolution;
      }
      await pausePlayingSource(deckId);
      if (!isLoadCurrent(deckId, loadGeneration)) {
        return loaded();
      }
      await commitRadio(deckId, loadGeneration, resolution.radio, "paused");
      return activationFailed(deckId, loadGeneration) ?? loaded();
    } catch (error) {
      if (isLoadCurrent(deckId, loadGeneration)) {
        return fileLoadFailed(
          deckId,
          error instanceof Error
            ? error.message
            : "Failed to resolve audio URL",
          "DJ_STATIC_AUDIO_RESOLVE_FAILED",
          error
        );
      }
    }
    return loaded();
  }

  async function loadTrackIntent(
    deckId: DeckId,
    loadGeneration: number,
    intent: Extract<DjDeckLoadIntent, { type: "track" | "track-url" }>
  ): Promise<DeckSourceLoadResult> {
    if (isDeviceInputMetadata(intent.radio?.platformMetadata)) {
      await commitRadio(deckId, loadGeneration, intent.radio, "paused", false);
      return loaded();
    }
    if (!intent.radio) {
      await commitRadio(deckId, loadGeneration, null);
      return loaded();
    }
    const sourceUrl =
      intent.type === "track-url" ? intent.streamUrl : intent.radio.streamUrl;
    setPendingTrack(deckId, sourceUrl);
    const resolved = await resolveTrack(
      deckId,
      loadGeneration,
      intent.radio,
      sourceUrl
    );
    if (!(resolved && isLoadCurrent(deckId, loadGeneration))) {
      return loaded();
    }
    await pausePlayingSource(deckId);
    if (!isLoadCurrent(deckId, loadGeneration)) {
      return loaded();
    }
    await commitRadio(deckId, loadGeneration, { ...intent.radio, ...resolved });
    if (intent.autoPlay && isLoadCurrent(deckId, loadGeneration)) {
      await play(deckId);
    }
    return loaded();
  }

  async function loadSource(
    deckId: DeckId,
    intent: DeckSourceLoadIntent
  ): Promise<DjDeckSourceResult> {
    const loadGeneration = beginSourceLoad(deckId);
    try {
      switch (intent.type) {
        case "radio": {
          // Restored/library shares return paused: the picker needs a gesture.
          await commitRadio(
            deckId,
            loadGeneration,
            intent.radio,
            "preserve",
            !isDisplayCapture(intent.radio)
          );
          return loaded();
        }
        case "device-input": {
          return await loadDeviceIntent(deckId, loadGeneration, intent);
        }
        case "files": {
          return await loadFilesIntent(deckId, loadGeneration, intent.files);
        }
        case "file": {
          return await loadFileIntent(deckId, loadGeneration, intent.file);
        }
        case "static-audio-url": {
          return await loadStaticUrlIntent(deckId, loadGeneration, intent.url);
        }
        case "track":
        case "track-url": {
          return await loadTrackIntent(deckId, loadGeneration, intent);
        }
        default: {
          return intent satisfies never;
        }
      }
    } finally {
      if (isLoadCurrent(deckId, loadGeneration)) {
        setPendingTrack(deckId, null);
      }
    }
  }

  const load = async (
    deckId: DeckId,
    intent: DjDeckLoadIntent
  ): Promise<DjDeckLoadResult> =>
    intent.type === "library"
      ? await loadLibraryIntent(deckId, intent.radio)
      : await loadSource(deckId, intent);

  const transport = async (
    deckId: DeckId,
    intent: DjDeckTransportIntent
  ): Promise<void> => {
    if (intent.type === "play") {
      await play(deckId);
      return;
    }
    if (intent.type === "pause") {
      await pause(deckId);
      return;
    }
    if (intent.type === "toggle") {
      if (getPlaybackChannelRuntime(deckId).isPlaying) {
        await pause(deckId);
      } else {
        await play(deckId);
      }
      return;
    }
    if (intent.type === "seek") {
      const { soundId } = getPlaybackChannelRuntime(deckId);
      if (soundId) {
        await options.audio.transport(soundId, intent);
        refreshTrackProgress(soundId);
      }
      return;
    }
    const radio = getPlaybackChannel("dj", deckId)?.radio ?? null;
    if (!radio) {
      return;
    }
    const loadGeneration = beginSourceLoad(deckId);
    await resetPersistedState(deckId, false);
    if (isDisplayCapture(radio)) {
      // Reloading would end the share and reopen the picker, outside the
      // click once the reset awaited: reset the shared capture in place.
      resetLiveStrip(deckId, loadGeneration);
      return;
    }
    await commitRadio(deckId, loadGeneration, radio);
  };

  const resetLiveStrip = (deckId: DeckId, loadGeneration: number): void => {
    const channel = getPlaybackChannel("dj", deckId);
    if (!(channel && isLoadCurrent(deckId, loadGeneration))) {
      return;
    }
    const strip: DjDeckAudioChange[] = [
      { muted: channel.muted, type: "mute" },
      { pan: channel.pan, type: "pan" },
      { speed: channel.speed, type: "speed" },
      { type: "channel-filter", value: channel.channelFilter },
      { filter: channel.filter as FilterConfig, type: "filter" },
    ];
    for (const input of strip) {
      changeActiveSound(deckId, input);
    }
    applyCrossfade();
  };

  const changeActiveSound = (
    deckId: DeckId,
    input: DjDeckAudioChange
  ): void => {
    const { soundId } = getPlaybackChannelRuntime(deckId);
    if (soundId) {
      options.audio.change(soundId, input);
    }
  };

  const changeDeviceSelection = (
    deckId: DeckId,
    selection: ChannelSelection
  ): void => {
    const metadata = getPlaybackChannel("dj", deckId)?.radio?.platformMetadata;
    if (!isDeviceInputMetadata(metadata)) {
      return;
    }
    const { soundId } = getPlaybackChannelRuntime(deckId);
    if (soundId) {
      options.audio.setDeviceChannelSelection(soundId, selection);
    }
    updatePlaybackChannel("dj", deckId, (draft) => {
      const current = draft.radio?.platformMetadata;
      if (isDeviceInputMetadata(current)) {
        current.channelSelection = selection;
      }
    });
  };

  const changeCue = (deckId: DeckId, requested?: boolean): void => {
    const current = getPlaybackChannel("dj", deckId)?.cueEnabled ?? false;
    if (requested === undefined && !getAudioSettings().cueOutputId) {
      return;
    }
    const enabled = requested ?? !current;
    const runtime = runtimes[deckId];
    const { soundId } = getPlaybackChannelRuntime(deckId);
    if (runtime.cueRegistration) {
      runtime.cueRegistration.setEnabled(enabled);
    } else {
      runtime.cueRegistration = options.output.registerCueDeck(
        deckId,
        soundId ? options.audio.getCueTap(soundId) : null,
        enabled
      );
    }
    updatePlaybackChannel("dj", deckId, (draft) => {
      draft.cueEnabled = enabled;
    });
  };

  const change = (deckId: DeckId, input: DjDeckChange): void => {
    const update = (
      updater: (draft: PlaybackChannelRecord) => void,
      apply?: () => void
    ) =>
      getPlaybackSessionPersistence("dj").update((session) => {
        const channel = session.channels.find((entry) => entry.id === deckId);
        if (channel) {
          updater(channel);
        }
      }, apply);
    const applyStrip = () => {
      const channel = getPlaybackChannel("dj", deckId);
      if (!channel) {
        return;
      }
      switch (input.type) {
        case "mute": {
          changeActiveSound(deckId, { muted: channel.muted, type: "mute" });
          break;
        }
        case "pan": {
          changeActiveSound(deckId, { pan: channel.pan, type: "pan" });
          break;
        }
        case "speed": {
          changeActiveSound(deckId, { speed: channel.speed, type: "speed" });
          break;
        }
        case "channel-filter": {
          changeActiveSound(deckId, {
            type: "channel-filter",
            value: channel.channelFilter,
          });
          break;
        }
        case "filter": {
          changeActiveSound(deckId, { filter: channel.filter, type: "filter" });
          break;
        }
        default: {
          break;
        }
      }
    };
    switch (input.type) {
      case "autoplay": {
        update((draft) => {
          draft.autoplay = input.enabled;
        });
        return;
      }
      case "repeat": {
        update((draft) => {
          draft.repeat = input.enabled;
        });
        return;
      }
      case "volume": {
        update((draft) => {
          draft.volume = input.volume;
        }, applyCrossfade);
        return;
      }
      case "mute": {
        update((draft) => {
          draft.muted = input.muted;
        }, applyStrip);
        return;
      }
      case "pan": {
        update((draft) => {
          draft.pan = input.pan;
        }, applyStrip);
        return;
      }
      case "speed": {
        update((draft) => {
          draft.speed = input.speed;
        }, applyStrip);
        return;
      }
      case "channel-filter": {
        update((draft) => {
          draft.channelFilter = input.value;
        }, applyStrip);
        return;
      }
      case "filter": {
        update((draft) => {
          draft.filter = input.filter;
        }, applyStrip);
        return;
      }
      case "effects-dry-wet": {
        options.effects
          .change(effectsRef(deckId), {
            type: "set-dry-wet",
            value: input.value,
          })
          .catch(reportEffectsError);
        return;
      }
      case "effect": {
        options.effects
          .change(effectsRef(deckId), input.change)
          .catch(reportEffectsError);
        return;
      }
      case "device-channel-selection": {
        changeDeviceSelection(deckId, input.selection);
        return;
      }
      case "cue": {
        changeCue(deckId, input.enabled);
        return;
      }
      default: {
        assertNever(input);
      }
    }
  };

  const handles = {} as Record<DeckId, DjDeckHandle>;
  for (const deckId of ["deck-a", "deck-b"] as const) {
    handles[deckId] = {
      change: (input) => {
        subscribeToOutputErrors();
        change(deckId, input);
      },
      load: (intent) => {
        subscribeToOutputErrors();
        return load(deckId, intent);
      },
      transport: (intent) => {
        subscribeToOutputErrors();
        return transport(deckId, intent);
      },
    };
  }

  return {
    deactivate() {
      flushPlaybackSessionWrites();
      for (const deckId of ["deck-a", "deck-b"] as const) {
        setPendingSource(deckId, null);
        for (const fileUrl of localAudioUrls(
          getPlaybackChannel("dj", deckId)?.radio
        )) {
          releaseFileUrl(fileUrl);
        }
        beginLoad(deckId);
        beginGeneration(deckId);
        deactivateDeck(deckId);
        runtimes[deckId].cueRegistration?.cleanup();
        runtimes[deckId].cueRegistration = null;
      }
      options.output.releaseCue();
      outputErrorCleanup?.();
      outputErrorCleanup = null;
      clearDjErrorSurface();
    },
    deck: (deckId) => handles[deckId],
    pendingSource,
    pendingTrack,
  };
}

const instances = new WeakMap<
  PlaybackActionContext,
  DjDeckModuleWithPendingTrack
>();

export function getDjDeckModule(
  context = getDefaultPlaybackActionContext()
): DjDeckModuleWithPendingTrack {
  const existing = instances.get(context);
  if (existing) {
    return existing;
  }
  const module = createDjDeckModule({
    audio: createBrowserAudioAdapter(context),
    context,
    effects: channelEffects,
    output: context.getMainOutputRouter() ?? getOutputRouting(),
    platform: productionPlatform,
  });
  instances.set(context, module);
  return module;
}

export function createDjDeckEffectChange(
  type: EffectType,
  effectId = generateId()
): DjDeckChange {
  const effect: EffectConfig = createDefaultEffectConfig(type, effectId, 0);
  return { change: { effect, type: "add" }, type: "effect" };
}

export type { PlaybackActionError } from "@/lib/playback-action-errors.js";
