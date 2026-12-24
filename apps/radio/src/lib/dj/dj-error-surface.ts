import { capturePlaybackError } from "@avoid.quest/error";

import type { Radio } from "@/lib/audio";
import {
  clearDjErrors,
  getDjError,
  setDjError,
} from "@/lib/stores/dj-runtime-store";

export type ReportDjError = (
  message: string,
  code: string,
  error?: unknown,
  radio?: Radio | null,
  channelId?: string | null
) => void;

/** Clears what a deck says, or without one everything. */
export function clearDjErrorSurface(channelId?: string): void {
  if (channelId) {
    setDjError(null, channelId);
  } else {
    clearDjErrors();
  }
}

/**
 * Record a DJ failure for diagnostics without showing it in the mixer, for
 * failures the UI already shows next to the control that caused them.
 */
export const captureDjError: ReportDjError = (message, code, error, radio) => {
  capturePlaybackError(error ?? new Error(message), {
    errorCode: code,
    errorMessage: message,
    mode: "dj",
    radioId: radio?.id,
    radioName: radio?.name,
    retryPhase: "none",
    streamUrl: radio?.streamUrl,
  });
};

export const reportDjErrorSurface: ReportDjError = (
  message,
  code,
  error,
  radio,
  channelId
) => {
  setDjError(message, channelId ?? null);
  captureDjError(message, code, error, radio, channelId);
};

let outputError: string | null = null;

/** Every deck goes through the same outputs, so the mixer says it, once. */
export function reportDjOutputError(error: unknown): void {
  outputError =
    error instanceof Error ? error.message : "Failed to apply output settings";
  reportDjErrorSurface(outputError, "DJ_OUTPUT_ROUTER_ERROR", error);
}

/** For a new try: takes back what `reportDjOutputError` said, and nothing else. */
export function clearDjOutputError(): void {
  if (outputError !== null && getDjError() === outputError) {
    setDjError(null);
  }
  outputError = null;
}
