import { AppError } from "@avoid.quest/error";
import { acquirePcmCapture } from "@avoid.quest/media/capture";
import type { PcmCapture, PcmCaptureOptions } from "@avoid.quest/media/capture";
import {
  generateShazamSignatureFromFloat32,
  RecognizedSongSchema,
} from "@avoid.quest/media/recognize";
import type { RecognizedSong } from "@avoid.quest/media/recognize";
import { Cause, Effect, Exit, Result, Schema } from "effect";
import type { Scope } from "effect";

const RECOGNIZE_ENDPOINT = "/api/recognize";
const DEFAULT_CAPTURE_SECONDS = 5;
const MIN_CAPTURE_SECONDS = 3;
/** Extra wait for the first chunks while a stream (re)buffers. */
const CAPTURE_GRACE_SECONDS = 3;
const POLL_INTERVAL_MS = 100;
/** About -80 dBFS: anything quieter is treated as silence. */
const SILENCE_RMS = 1e-4;

export type RecognizeErrorCode =
  | "RECOGNIZE_ABORTED"
  | "RECOGNIZE_CAPTURE_FAILED"
  | "RECOGNIZE_NO_AUDIO"
  | "RECOGNIZE_RATE_LIMITED"
  | "RECOGNIZE_TIMEOUT"
  | "RECOGNIZE_UNAVAILABLE"
  | "RECOGNIZE_UNSUPPORTED";

const ERRORS: Record<
  RecognizeErrorCode,
  { category: AppError["category"]; safeMessage: string }
> = {
  RECOGNIZE_ABORTED: {
    category: "cancellation",
    safeMessage: "Song identification was cancelled.",
  },
  RECOGNIZE_CAPTURE_FAILED: {
    category: "playback",
    safeMessage: "Couldn't listen to this station. Try again.",
  },
  RECOGNIZE_NO_AUDIO: {
    category: "validation",
    safeMessage: "Couldn't hear any music. Try again while the station plays.",
  },
  RECOGNIZE_RATE_LIMITED: {
    category: "rate_limit",
    safeMessage: "Too many tries. Wait a minute and try again.",
  },
  RECOGNIZE_TIMEOUT: {
    category: "network",
    safeMessage: "Song identification took too long. Try again.",
  },
  RECOGNIZE_UNAVAILABLE: {
    category: "dependency",
    safeMessage: "Song identification is unavailable right now.",
  },
  RECOGNIZE_UNSUPPORTED: {
    category: "playback",
    safeMessage: "Song identification requires Web Audio playback.",
  },
};

export function recognizeError(code: RecognizeErrorCode): AppError {
  return new AppError({ code, expected: true, ...ERRORS[code] });
}

export type AcquireCapture = (
  context: BaseAudioContext,
  source: AudioNode,
  options: PcmCaptureOptions
) => Effect.Effect<PcmCapture, { readonly _tag: string }, Scope.Scope>;

export type IdentifySongOptions = {
  /** The node to listen to, e.g. a sound's pre-fader tap; `null` when native. */
  readonly source: AudioNode | null;
  /** The bundled `pcm-capture` worklet URL (Vite `?url`). */
  readonly workletUrl?: string;
  readonly signal?: AbortSignal;
  readonly onPhase?: (phase: "listening" | "identifying") => void;
  readonly captureSeconds?: number;
  readonly maxWaitSeconds?: number;
  readonly fetch?: typeof globalThis.fetch;
  readonly acquireCapture?: AcquireCapture;
};

const RecognizeResponseSchema = Schema.Struct({
  match: Schema.NullOr(RecognizedSongSchema),
  ok: Schema.Literal(true),
});
const decodeRecognizeResponse = Schema.decodeUnknownResult(
  RecognizeResponseSchema
);

function httpsUrl(value: string | undefined): string | undefined {
  if (!value) {
    return undefined;
  }
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

/** Keeps only HTTPS links, whatever the server returned. */
function safeSong(song: RecognizedSong): RecognizedSong {
  const { artworkUrl, url, ...rest } = song;
  const safeArtwork = httpsUrl(artworkUrl);
  const safeUrl = httpsUrl(url);
  return {
    ...rest,
    ...(safeArtwork === undefined ? {} : { artworkUrl: safeArtwork }),
    ...(safeUrl === undefined ? {} : { url: safeUrl }),
  };
}

export function rms(samples: Float32Array): number {
  if (samples.length === 0) {
    return 0;
  }
  let sum = 0;
  for (const sample of samples) {
    sum += sample * sample;
  }
  return Math.sqrt(sum / samples.length);
}

type Signature = { readonly uri: string; readonly sampleMs: number };

/**
 * Taps `source` only until the window is captured: the capture's scope closes
 * (disconnecting its worklet) before the signature is made, and on failure or
 * interruption.
 */
const captureSignature = Effect.fn("Recognize.captureSignature")(function* (
  source: AudioNode,
  options: IdentifySongOptions
): Effect.fn.Return<Signature, AppError> {
  const acquire: AcquireCapture = options.acquireCapture ?? acquirePcmCapture;
  const captureSeconds = options.captureSeconds ?? DEFAULT_CAPTURE_SECONDS;
  const maxWaitMs =
    (options.maxWaitSeconds ?? captureSeconds + CAPTURE_GRACE_SECONDS) * 1000;
  const minSeconds = Math.min(MIN_CAPTURE_SECONDS, captureSeconds);

  const { samples, sampleRate } = yield* Effect.scoped(
    Effect.gen(function* () {
      const capture = yield* acquire(source.context, source, {
        maxSeconds: captureSeconds,
        ...(options.workletUrl === undefined
          ? {}
          : { workletOptions: { moduleUrl: options.workletUrl } }),
      }).pipe(
        Effect.mapError((error) =>
          recognizeError(
            error._tag === "AudioUnsupportedError"
              ? "RECOGNIZE_UNSUPPORTED"
              : "RECOGNIZE_CAPTURE_FAILED"
          )
        )
      );
      let waitedMs = 0;
      while (
        capture.bufferedSeconds() < captureSeconds &&
        waitedMs < maxWaitMs
      ) {
        yield* Effect.sleep(POLL_INTERVAL_MS);
        waitedMs += POLL_INTERVAL_MS;
      }
      return {
        sampleRate: capture.sampleRate,
        samples: capture.snapshot(captureSeconds),
      };
    })
  );

  const level = rms(samples);
  // NaN or Infinity samples are broken audio, not music.
  if (
    samples.length < minSeconds * sampleRate ||
    !Number.isFinite(level) ||
    level < SILENCE_RMS
  ) {
    return yield* Effect.fail(recognizeError("RECOGNIZE_NO_AUDIO"));
  }
  const signature = yield* generateShazamSignatureFromFloat32(
    samples,
    sampleRate
  ).pipe(Effect.mapError(() => recognizeError("RECOGNIZE_NO_AUDIO")));
  return { sampleMs: signature.sampleMs, uri: signature.uri };
});

function statusError(status: number): AppError {
  if (status === 429) {
    return recognizeError("RECOGNIZE_RATE_LIMITED");
  }
  if (status === 504) {
    return recognizeError("RECOGNIZE_TIMEOUT");
  }
  return recognizeError("RECOGNIZE_UNAVAILABLE");
}

async function lookup(
  signature: Signature,
  options: IdentifySongOptions
): Promise<RecognizedSong | null> {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const { signal } = options;
  let response: Response;
  try {
    response = await fetchImpl(RECOGNIZE_ENDPOINT, {
      body: JSON.stringify(signature),
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      method: "POST",
      signal,
    });
  } catch {
    throw recognizeError(
      signal?.aborted ? "RECOGNIZE_ABORTED" : "RECOGNIZE_UNAVAILABLE"
    );
  }
  if (!response.ok) {
    throw statusError(response.status);
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw recognizeError(
      signal?.aborted ? "RECOGNIZE_ABORTED" : "RECOGNIZE_UNAVAILABLE"
    );
  }
  const decoded = decodeRecognizeResponse(body);
  if (Result.isFailure(decoded)) {
    throw recognizeError("RECOGNIZE_UNAVAILABLE");
  }
  return decoded.success.match ? safeSong(decoded.success.match) : null;
}

/**
 * Listens to `source` for a few seconds, fingerprints it locally, and asks
 * `/api/recognize` for a match. Only the Shazam signature leaves the browser.
 * Rejects with an `AppError` whose `code` is a `RecognizeErrorCode`.
 */
export async function identifySong(
  options: IdentifySongOptions
): Promise<RecognizedSong | null> {
  const { signal, source } = options;
  if (signal?.aborted) {
    throw recognizeError("RECOGNIZE_ABORTED");
  }
  if (!source) {
    throw recognizeError("RECOGNIZE_UNSUPPORTED");
  }
  options.onPhase?.("listening");
  const exit = await Effect.runPromiseExit(captureSignature(source, options), {
    signal,
  });
  if (Exit.isFailure(exit)) {
    const failure = Cause.findError(exit.cause);
    if (Result.isSuccess(failure)) {
      throw failure.success;
    }
    throw recognizeError(
      signal?.aborted ? "RECOGNIZE_ABORTED" : "RECOGNIZE_CAPTURE_FAILED"
    );
  }
  if (signal?.aborted) {
    throw recognizeError("RECOGNIZE_ABORTED");
  }
  options.onPhase?.("identifying");
  return await lookup(exit.value, options);
}
