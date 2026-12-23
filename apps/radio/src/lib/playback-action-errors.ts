import { AppError, capturePlaybackError } from "@avoid.quest/error";
import { Schema } from "effect";

import type { AudioError, AudioErrorCode, Radio } from "@/lib/audio";
import { generateErrorId } from "@/lib/audio/playback";
import { DisplayAudioError } from "@/lib/audio/playback/display-audio";
import { StreamRefreshError } from "@/lib/platform-stream-refresh";

type PlaybackActionMode = "single" | "node" | "dj";

export type PlaybackActionError = {
  mode: PlaybackActionMode;
  code: AudioErrorCode;
  userMessage: string;
  rawMessage: string | null;
  cause: unknown;
  channelId?: string;
  radio?: Radio;
};

export type PlaybackActionErrorReporter = (error: PlaybackActionError) => void;

export type PlaybackActionErrorInput = {
  mode: PlaybackActionMode;
  code?: AudioErrorCode;
  cause: unknown;
  channelId?: string;
  radio?: Radio;
  fallbackMessage?: string;
};

const DEFAULT_PLAYBACK_START_ERROR_MESSAGE =
  "Playback could not start. Check the station stream and try again.";

function getRawErrorMessage(error: unknown): string | null {
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === "string") {
    return error;
  }
  return null;
}

function messageIncludesAny(message: string, fragments: readonly string[]) {
  return fragments.some((fragment) => message.includes(fragment));
}

export function isPlaybackActionError(
  error: unknown
): error is PlaybackActionError {
  return (
    typeof error === "object" &&
    error !== null &&
    "userMessage" in error &&
    typeof error.userMessage === "string" &&
    "cause" in error &&
    "code" in error &&
    typeof error.code === "string" &&
    "mode" in error &&
    ["single", "node", "dj"].includes(String(error.mode))
  );
}

const isStreamRefreshError = Schema.is(StreamRefreshError);

function getFriendlyPlaybackErrorMessage(
  error: unknown,
  fallback = DEFAULT_PLAYBACK_START_ERROR_MESSAGE
): string {
  if (error instanceof AppError && error.code === "UNSUPPORTED_RADIO_GRAPH") {
    return error.safeMessage;
  }
  // These say themselves what to do: they are no station stream or mic.
  if (error instanceof DisplayAudioError || isStreamRefreshError(error)) {
    return error.message;
  }
  if (typeof DOMException !== "undefined" && error instanceof DOMException) {
    if (error.name === "NotAllowedError") {
      return "Playback needs browser audio permission before it can start.";
    }
    if (error.name === "NotFoundError") {
      return "The selected audio device is no longer available.";
    }
  }

  const rawMessage = getRawErrorMessage(error)?.toLowerCase() ?? "";
  if (
    messageIncludesAny(rawMessage, ["notallowed", "permission", "user gesture"])
  ) {
    return "Playback needs browser audio permission before it can start.";
  }
  if (
    messageIncludesAny(rawMessage, [
      "not found",
      "cleaned up",
      "source_not_found",
    ])
  ) {
    return "Playback source is no longer available. Reload the station and try again.";
  }
  // mediaElementError phrases: format/decode before reachability. Do not match
  // bare "stream" — that mislabels format failures as URL problems.
  if (messageIncludesAny(rawMessage, ["format is not supported"])) {
    return "This audio format is not supported. Check the station stream or try another source.";
  }
  if (messageIncludesAny(rawMessage, ["could not be decoded"])) {
    return "The stream could not be decoded. Try another station or format.";
  }
  if (
    messageIncludesAny(rawMessage, [
      "network",
      "fetch",
      "failed to load",
      "timed out",
    ])
  ) {
    return "The stream could not be reached. Check the station URL and try again.";
  }

  return fallback;
}

export function createPlaybackActionError(
  input: PlaybackActionErrorInput
): PlaybackActionError {
  return {
    cause: input.cause,
    channelId: input.channelId,
    code: input.code ?? "PLAY_ERROR",
    mode: input.mode,
    radio: input.radio,
    rawMessage: getRawErrorMessage(input.cause),
    userMessage: getFriendlyPlaybackErrorMessage(
      input.cause,
      input.fallbackMessage
    ),
  };
}

export function toRuntimeAudioError(
  error: unknown,
  code: AudioErrorCode = "PLAY_ERROR",
  radio?: Radio
): AudioError {
  const normalized = isPlaybackActionError(error)
    ? error
    : createPlaybackActionError({
        cause: error,
        code,
        mode: "single",
        radio,
      });

  return {
    code: normalized.code,
    id: generateErrorId(),
    message: normalized.userMessage,
    radio: normalized.radio ?? radio,
    timestamp: Date.now(),
  };
}

export function reportPlaybackActionError(
  reportError: PlaybackActionErrorReporter,
  input: PlaybackActionErrorInput
): PlaybackActionError {
  const error = createPlaybackActionError(input);
  reportError(error);
  return error;
}

/** Production reporter shared by Single, Node and DJ action owners. */
export const capturePlaybackActionError: PlaybackActionErrorReporter = (
  error
) => {
  const { cause } = error;
  const userOutcome =
    cause instanceof DisplayAudioError ||
    (typeof DOMException !== "undefined" &&
      cause instanceof DOMException &&
      ["NotAllowedError", "PermissionDeniedError", "NotFoundError"].includes(
        cause.name
      ));
  capturePlaybackError(
    userOutcome
      ? new AppError({
          category: "validation",
          code: error.code,
          expected: true,
          safeMessage: error.userMessage,
        })
      : cause,
    {
      errorCode: error.code,
      errorMessage: error.userMessage,
      mode: error.mode,
      streamUrl: error.radio?.streamUrl,
    }
  );
};
