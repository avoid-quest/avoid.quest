import {
  createMediaEngine,
  getMediaElementSourceNode,
} from "@avoid.quest/media/playback";
import type {
  MediaEngine,
  MediaEngineSnapshot,
} from "@avoid.quest/media/playback";
import { Effect } from "effect";

import { acquireScopedSync } from "../../effect-scope.js";
import { toOptions, toRadioError, toSource } from "./media-input.js";
import type {
  PlaybackInput,
  PlaybackSource,
  PlaybackSourceCallbacks,
} from "./playback-source.js";

export class MediaElementPlaybackSource implements PlaybackSource {
  readonly id: string;
  readonly output: GainNode | null;
  private readonly audio = new Audio();
  private readonly callbacks: PlaybackSourceCallbacks;
  private readonly player: MediaEngine;
  private readonly releasePlayer: () => void;
  hasPlayed = false;
  private last: MediaEngineSnapshot;
  /** As its owner knows it. */
  private speed = 1;

  constructor(
    context: AudioContext | null,
    id: string,
    callbacks: PlaybackSourceCallbacks = {}
  ) {
    this.id = id;
    this.callbacks = callbacks;
    this.audio.preload = "auto";
    this.output = context?.createGain() ?? null;
    if (context && this.output) {
      this.audio.crossOrigin = "anonymous";
      Effect.runSync(
        getMediaElementSourceNode(context, this.audio, {
          connectToDestination: false,
        })
      ).connect(this.output);
    }
    const player = acquireScopedSync(
      createMediaEngine({
        element: this.audio,
        onChange: (now) => this.handleChange(now),
      })
    );
    this.player = player.value;
    this.releasePlayer = player.release;
    this.last = this.player.getSnapshot();
  }

  get currentTime(): number {
    return this.player.getSnapshot().currentTime;
  }

  get duration(): number {
    return this.player.getSnapshot().duration ?? Number.POSITIVE_INFINITY;
  }

  get isActive(): boolean {
    return !["idle", "ended", "failed"].includes(this.status);
  }

  get status(): MediaEngineSnapshot["status"] {
    return this.player.getSnapshot().status;
  }

  get volume(): number {
    return (
      this.output?.gain.value ?? (this.audio.muted ? 0 : this.audio.volume)
    );
  }

  set volume(value: number) {
    const volume = Math.max(0, Math.min(1, value));
    if (this.output) {
      this.output.gain.value = volume;
    } else {
      // iOS ignores a media element's volume, so there 0 has to mute it.
      this.player.setMuted(volume === 0);
      this.player.setVolume(volume);
    }
  }

  load(input: PlaybackInput, startPositionSeconds?: number): void {
    this.hasPlayed = false;
    this.player.load(toSource(input), {
      ...toOptions(input),
      renew: input.renew,
      startPositionSeconds,
    });
  }

  /** Call it in the tap that asked for it, right after `load`. */
  play(): Promise<void> {
    return Effect.runPromise(
      this.player.play().pipe(
        // A later pause, load or stop has the say now.
        Effect.catchIf(
          (error) => error.code === "AbortError",
          () => Effect.void
        ),
        Effect.mapError(toRadioError)
      )
    );
  }

  pause(): void {
    this.player.pause();
  }

  seek(position: number): void {
    if (Number.isFinite(this.duration)) {
      this.player.seek(Math.max(0, position));
    }
  }

  setPlaybackRate(rate: number): void {
    this.speed = rate;
    this.tellSpeed(this.player.setPlaybackRate(rate));
  }

  setPreservesPitch(preservesPitch: boolean): void {
    this.player.setPreservesPitch(preservesPitch);
  }

  stop(): void {
    this.player.dispose();
    this.releasePlayer();
    this.callbacks.onEnded?.();
  }

  cleanup(): void {
    this.player.dispose();
    this.releasePlayer();
    this.output?.disconnect();
  }

  private tellSpeed(speed: number): void {
    if (speed !== this.speed) {
      this.speed = speed;
      this.callbacks.onSpeed?.(speed);
    }
  }

  private handleChange(now: MediaEngineSnapshot): void {
    const { callbacks, last } = this;
    this.last = now;
    this.tellSpeed(now.playbackRate);
    const { error, status } = now;
    this.hasPlayed ||= status === "playing";
    if (status === last.status) {
      return;
    }
    if (status === "playing") {
      callbacks.onPlaying?.();
    } else if (status === "ended") {
      callbacks.onEnded?.();
    } else if (status === "failed" && error) {
      callbacks.onError?.(toRadioError(error));
    } else if (this.hasPlayed) {
      // Until it plays, its owner waits for `play`.
      if (status === "loading") {
        callbacks.onBuffering?.(true);
      } else if (status === "paused") {
        callbacks.onPaused?.();
      }
    }
  }
}
