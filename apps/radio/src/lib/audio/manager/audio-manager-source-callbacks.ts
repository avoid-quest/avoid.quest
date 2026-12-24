import type {
  DeviceSourceCallbacks,
  PlaybackSourceCallbacks,
} from "../playback/index.js";
import { notifySoundError, notifySoundState } from "./audio-manager-state.js";
import type { NotifySoundListeners } from "./audio-manager-state.js";
import type { SoundInstance } from "./audio-manager-types.js";

type SourceCallbackParams = {
  instance: SoundInstance;
  soundId: string;
  notifyListeners: NotifySoundListeners;
  isCurrent?: () => boolean;
  isStarting?: () => boolean;
};

function createPlaybackSourceCallbacks({
  instance,
  soundId,
  notifyListeners,
  isCurrent = () => true,
  isStarting = () => instance.loading,
}: SourceCallbackParams): PlaybackSourceCallbacks {
  return {
    onBuffering: (isBuffering) => {
      if (!isCurrent()) {
        return;
      }
      instance.buffering = isBuffering;
      notifySoundState(notifyListeners, soundId, instance, {
        error: null,
        isPlaying: instance.playing,
      });
    },
    onEnded: () => {
      if (!isCurrent()) {
        return;
      }
      instance.playing = false;
      notifySoundState(notifyListeners, soundId, instance, {
        hasEnded: true,
        isPlaying: false,
      });
    },
    onError: (error) => {
      if (!isCurrent()) {
        return;
      }
      const duringStart = isStarting();
      // A platform says best why its track stopped.
      const failure = instance.renewalFailure ?? error;
      instance.playing = false;
      instance.loading = false;
      notifySoundError(
        notifyListeners,
        soundId,
        instance,
        "STREAM_FETCH_FAILED",
        failure.message,
        { cause: failure, duringStart }
      );
    },
    onPaused: () => {
      if (!isCurrent()) {
        return;
      }
      instance.playing = false;
      instance.buffering = false;
      notifySoundState(notifyListeners, soundId, instance, {
        error: null,
        isPlaying: false,
      });
    },
    onPlaying: () => {
      if (!isCurrent()) {
        return;
      }
      instance.loading = false;
      instance.buffering = false;
      instance.playing = true;
      instance.renewalFailure = undefined;
      notifySoundState(notifyListeners, soundId, instance, {
        error: null,
        isPlaying: true,
      });
    },
    onSpeed: (speed) => {
      if (isCurrent()) {
        notifySoundState(notifyListeners, soundId, instance, { speed });
      }
    },
  };
}

function createDeviceSourceCallbacks({
  instance,
  soundId,
  notifyListeners,
}: SourceCallbackParams): DeviceSourceCallbacks {
  return {
    onActive: () => {
      instance.loading = false;
      instance.playing = true;
      notifySoundState(notifyListeners, soundId, instance, {
        error: null,
        isPlaying: true,
      });
    },
    onError: (error) => {
      const duringStart = instance.loading;
      instance.playing = false;
      instance.loading = false;
      notifySoundError(
        notifyListeners,
        soundId,
        instance,
        "PLAYBACK_FAILED",
        error.message,
        { cause: error, duringStart }
      );
    },
    onInactive: () => {
      instance.playing = false;
      notifySoundState(notifyListeners, soundId, instance, {
        error: null,
        isPlaying: false,
      });
    },
  };
}

export { createDeviceSourceCallbacks, createPlaybackSourceCallbacks };
