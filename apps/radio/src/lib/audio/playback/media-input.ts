import type { AudioPlaybackError } from "@avoid.quest/media";
import type {
  MediaEngineLoadOptions,
  MediaEngineSource,
} from "@avoid.quest/media/playback";

import { createValidatedHlsFetchSetup } from "./hls-request.js";
import type { PlaybackInput } from "./playback-source.js";

const HLS_CONFIG = { fetchSetup: createValidatedHlsFetchSetup() };

const RADIO_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  MEDIA_ERR_ABORTED: "Audio playback was aborted",
  MEDIA_ERR_DECODE: "Audio stream could not be decoded",
  MEDIA_ERR_NETWORK: "Audio stream failed to load",
  MEDIA_ERR_SRC_NOT_SUPPORTED: "Audio stream format is not supported",
  MEDIA_LOAD_ERROR: "Audio playback failed",
  MEDIA_READY_TIMEOUT: "Audio stream timed out",
  STALL_TIMEOUT: "Audio stream timed out",
};

export function toRadioError(error: AudioPlaybackError): Error {
  return error.code === "NotAllowedError"
    ? new DOMException(error.message, error.code)
    : new Error(
        RADIO_ERROR_MESSAGES[error.code ?? ""] ??
          (error.reason === "network"
            ? RADIO_ERROR_MESSAGES.MEDIA_ERR_NETWORK
            : error.message),
        { cause: error }
      );
}

export const toSource = ({
  format,
  live,
  mimeType,
  src,
}: PlaybackInput): MediaEngineSource => ({
  live,
  mimeType,
  protocol: format,
  url: src,
});

export const toOptions = ({
  allowNativeHls,
}: PlaybackInput): Pick<MediaEngineLoadOptions, "hls" | "hlsConfig"> => ({
  hls: allowNativeHls ? undefined : ["hls.js"],
  hlsConfig: HLS_CONFIG,
});
