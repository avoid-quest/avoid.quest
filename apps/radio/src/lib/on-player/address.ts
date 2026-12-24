import { AudioPlaybackError } from "@avoid.quest/media";
import type { AudioError } from "@avoid.quest/media";
import type { PlayerOptions, ResolvedSource } from "@avoid.quest/media/player";
import { Effect } from "effect";

import type { Radio } from "@/lib/audio";
import { mapCaptureError } from "@/lib/audio/playback/display-audio";
import {
  toOptions,
  toRadioError,
  toSource,
} from "@/lib/audio/playback/media-input";
import { toPlaybackInput } from "@/lib/audio/playback/playback-input";
import { validatePlaybackStreamUrl } from "@/lib/audio/playback/url-validation";
import {
  lazyTrackRequest,
  radioOnTrack,
  renewalOf,
  StreamRefreshError,
} from "@/lib/platform-stream-refresh";
import type { ResolvePlatformStream } from "@/lib/platform-stream-refresh";
import { isDeviceInputMetadata } from "@/lib/platform-types";

import type { DeckTrack } from "./track";

const NOT_GIVEN = {
  spotify: "Couldn't get it from YouTube.",
  youtube: "YouTube doesn't give it out right now.",
} as const;

const refused = (message: string, cause?: unknown): StreamRefreshError =>
  new StreamRefreshError({ cause, isUnanswered: false, message });

const mediaOf = (
  radio: Radio
): Effect.Effect<ResolvedSource, StreamRefreshError> => {
  const input = toPlaybackInput(radio);
  return validatePlaybackStreamUrl(input.src).ok
    ? Effect.succeed({ ...toSource(input), ...toOptions(input) })
    : Effect.fail(refused("That address can't be played."));
};

/** A `yt:` or `spotify:track:` track at the address it plays from now. */
const matchOf = (
  radio: Radio,
  platform: keyof typeof NOT_GIVEN,
  resolveStream: ResolvePlatformStream
): Effect.Effect<Radio, StreamRefreshError> => {
  const { platformMetadata: metadata, streamUrl } = radio;
  const alone =
    metadata && "tracks" in metadata && metadata.tracks
      ? undefined
      : renewalOf(radio, resolveStream);
  return (
    alone ??
    Effect.tryPromise({
      catch: (cause) => refused(NOT_GIVEN[platform], cause),
      try: (signal) =>
        radioOnTrack(
          radio,
          streamUrl,
          (input) => resolveStream({ ...input, signal }),
          "initial-load"
        ),
    }).pipe(
      Effect.filterOrFail(
        (found) => found !== null,
        () => refused(NOT_GIVEN[platform])
      )
    )
  );
};

/** Finds what decks play, and remembers the address each track plays from, and why one doesn't. */
export function createAddresses(resolveStream: ResolvePlatformStream) {
  const found = new WeakMap<DeckTrack, Radio>();
  const failures = new WeakMap<DeckTrack, StreamRefreshError>();

  const find = (
    track: DeckTrack,
    again: boolean
  ): Effect.Effect<Radio, StreamRefreshError> => {
    const radio = found.get(track) ?? track.radio;
    const request = lazyTrackRequest(radio.streamUrl);
    if (request) {
      return matchOf(radio, request.platform, resolveStream);
    }
    return (
      (again ? renewalOf(radio, resolveStream) : undefined) ??
      Effect.succeed(radio)
    );
  };

  const resolve: NonNullable<PlayerOptions<DeckTrack>["resolve"]> = (
    track,
    again
  ) => {
    const { platformMetadata: metadata } = track.radio;
    if (isDeviceInputMetadata(metadata)) {
      return Effect.succeed({
        channels: metadata.channelSelection,
        echoCancellation: track.echoCancellation,
        input:
          metadata.capture === "display"
            ? "tab"
            : metadata.deviceId || "default",
      });
    }
    return find(track, again).pipe(
      Effect.flatMap((radio) =>
        Effect.map(mediaOf(radio), (source) => {
          found.set(track, radio);
          failures.delete(track);
          return source;
        })
      ),
      Effect.mapError((failure) => {
        failures.set(track, failure);
        return new AudioPlaybackError({
          message: failure.message,
          // The player goes on trying, unless the platform has said no.
          recoverable: failure.isUnanswered,
        });
      })
    );
  };

  return {
    /** The radio at the address its track plays from, as Radio saves it. */
    playing: (track: DeckTrack): Radio => found.get(track) ?? track.radio,
    /** Why a track doesn't play. A platform says best why its own doesn't. */
    reason: (track: DeckTrack | undefined, error: AudioError): Error => {
      const said = track && failures.get(track);
      if (said) {
        return said;
      }
      if (error._tag === "AudioCaptureError") {
        return mapCaptureError(error);
      }
      return error._tag === "AudioPlaybackError" ? toRadioError(error) : error;
    },
    resolve,
  };
}
