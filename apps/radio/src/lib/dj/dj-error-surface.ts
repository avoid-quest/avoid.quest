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

export function clearDjErrorSurface(channelId?: string): void {
  if (channelId) {
    setDjError(null, channelId);
  } else {
    clearDjErrors();
  }
}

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

export function reportDjOutputError(error: unknown): void {
  outputError =
    error instanceof Error ? error.message : "Failed to apply output settings";
  reportDjErrorSurface(outputError, "DJ_OUTPUT_ROUTER_ERROR", error);
}

export function clearDjOutputError(): void {
  if (outputError !== null && getDjError() === outputError) {
    setDjError(null);
  }
  outputError = null;
}
