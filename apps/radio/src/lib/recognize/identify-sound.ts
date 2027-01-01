import { AppError } from "@avoid.quest/error";
import { AudioUnsupportedError } from "@avoid.quest/media";
import { identify, RecognizedSongSchema } from "@avoid.quest/media/recognize";
import type {
  RecognizedSong,
  ShazamSignatureResult,
} from "@avoid.quest/media/recognize";
import { Effect, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import { getDeckSound } from "@/lib/player/sound";
import { runtime } from "@/lib/runtime";

const readAnswer = HttpClientResponse.schemaBodyJson(
  Schema.Struct({ match: Schema.NullOr(RecognizedSongSchema) })
);

/** One short line each: they stand where the question was. */
const MESSAGES = {
  RECOGNIZE_FAILED: "Couldn't look it up. Try again in a bit.",
  RECOGNIZE_NO_AUDIO: "Couldn't hear any music just now.",
  RECOGNIZE_RATE_LIMITED: "That's a lot of songs. Wait a minute.",
  RECOGNIZE_UNSUPPORTED: "This one doesn't let us listen in.",
} as const;

const failWith = (code: keyof typeof MESSAGES) =>
  new AppError({
    category: code === "RECOGNIZE_RATE_LIMITED" ? "rate_limit" : "playback",
    code,
    expected: true,
    safeMessage: MESSAGES[code],
  });

/** Shazam lets no page ask it, so Radio's server does. Only a fingerprint leaves the browser. */
const askServer = ({ sampleMs, uri }: ShazamSignatureResult) =>
  HttpClientRequest.post("/api/recognize").pipe(
    HttpClientRequest.bodyJsonUnsafe({ sampleMs, uri }),
    HttpClient.execute,
    Effect.filterOrFail(
      ({ status }) => status !== 429,
      () => failWith("RECOGNIZE_RATE_LIMITED")
    ),
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap(readAnswer),
    Effect.map(({ match }) => match)
  );

/** For stations whose server allows no other site, or that aren't https. */
const relay = (url: string) =>
  new URL(`/api/station-sound?url=${encodeURIComponent(url)}`, location.href)
    .href;

const listenTo = Effect.fnUntraced(function* (
  soundId: string,
  onHeard: () => void
) {
  const lookup = (heard: ShazamSignatureResult) => {
    onHeard();
    return askServer(heard);
  };
  const deck = getDeckSound(soundId);
  if (!deck) {
    return yield* Effect.fail(failWith("RECOGNIZE_NO_AUDIO"));
  }
  const { deckId, player } = deck;
  // What plays by itself stays that way, so that it goes on in the background: then only its address
  // is heard.
  const isPlain = player.state.channels[deckId]?.url !== undefined;
  const tap = isPlain
    ? () =>
        Effect.fail(
          new AudioUnsupportedError({ feature: "address", message: "" })
        )
    : player.tap;
  return yield* identify(
    { state: player.state, tap, time: player.time },
    deckId,
    lookup,
    { relay }
  );
});

/**
 * Which song a sound plays, or `null` when nobody knows it. Rejects with an `AppError` whose
 * message is for the listener, or when `signal` aborts.
 */
export const identifySound = (
  soundId: string,
  onHeard: () => void,
  signal: AbortSignal
): Promise<RecognizedSong | null> =>
  runtime.runPromise(
    listenTo(soundId, onHeard).pipe(
      Effect.mapError((failure) => {
        if (failure instanceof AppError) {
          return failure;
        }
        if (failure._tag === "AudioUnsupportedError") {
          return failWith("RECOGNIZE_UNSUPPORTED");
        }
        return failure._tag === "AudioRecognizeError"
          ? failWith("RECOGNIZE_NO_AUDIO")
          : failWith("RECOGNIZE_FAILED");
      })
    ),
    { signal }
  );
