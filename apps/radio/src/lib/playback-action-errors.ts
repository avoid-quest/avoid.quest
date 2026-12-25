import { AppError, capturePlaybackError } from "@avoid.quest/error";
import { Schema } from "effect";

import type { AudioError, AudioErrorCode, Radio } from "@/lib/audio";
import { DisplayAudioError } from "@/lib/audio/playback/display-audio";
import { generateErrorId } from "@/lib/audio/playback/types";
import { StreamRefreshError } from "@/lib/platform-stream-refresh";
import { isDeviceInputMetadata } from "@/lib/platform-types";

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
  /** What helps, where there is no Play left to press again. */
  nextStep?: string;
};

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

function getFriendlyPlaybackErrorMessage({
  cause: error,
  nextStep = "Press Play again.",
  fallbackMessage = `Couldn't start it. ${nextStep}`,
  radio,
}: PlaybackActionErrorInput): string {
  // While a browser waits for a tap, what to do is all that people need.
  const refused = isDeviceInputMetadata(radio?.platformMetadata)
    ? "Microphone blocked. Allow it in your browser settings."
    : nextStep;
  if (error instanceof AppError && error.code === "UNSUPPORTED_RADIO_GRAPH") {
    return error.safeMessage;
  }
  // These say themselves what to do: they are no station stream or mic.
  if (error instanceof DisplayAudioError || isStreamRefreshError(error)) {
    return error.message;
  }
  if (typeof DOMException !== "undefined" && error instanceof DOMException) {
    if (error.name === "NotAllowedError") {
      return refused;
    }
    if (error.name === "NotFoundError") {
      return "That device isn't there any more.";
    }
  }

  const rawMessage = getRawErrorMessage(error)?.toLowerCase() ?? "";
  if (
    messageIncludesAny(rawMessage, ["notallowed", "permission", "user gesture"])
  ) {
    return refused;
  }
  if (
    messageIncludesAny(rawMessage, [
      "not found",
      "cleaned up",
      "source_not_found",
    ])
  ) {
    return "It isn't there any more. Load it again.";
  }
  // mediaElementError phrases: format/decode before reachability. Do not match
  // bare "stream" — that mislabels format failures as URL problems.
  if (messageIncludesAny(rawMessage, ["format is not supported"])) {
    // Browsers say the same of an address that doesn't answer.
    return `Couldn't play it. ${nextStep}`;
  }
  if (messageIncludesAny(rawMessage, ["could not be decoded"])) {
    return "This browser can't play it.";
  }
  if (
    messageIncludesAny(rawMessage, [
      "network",
      "fetch",
      "failed to load",
      "timed out",
    ])
  ) {
    return `Couldn't reach it. ${nextStep}`;
  }

  return fallbackMessage;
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
    userMessage: getFriendlyPlaybackErrorMessage(input),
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
