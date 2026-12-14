import type { AudioCaptureError } from "@avoid.quest/audio";
import { requestDisplayAudio as kitRequestDisplayAudio } from "@avoid.quest/audio/playback";
import { Effect, Schema } from "effect";

export const BROWSER_AUDIO_SOURCES = [
  { id: "browser-audio", name: "Browser tab audio", url: "" },
  { id: "radio-shows", name: "Radio episodes / shows", url: "" },
] as const;

export type BrowserAudioSource = (typeof BROWSER_AUDIO_SOURCES)[number]["id"];

/** A sharing failure whose message is written for the user as it is. */
export class DisplayAudioError extends Schema.TaggedError<DisplayAudioError>()(
  "DisplayAudioError",
  {
    /** The user closed the picker or declined to share. */
    cancelled: Schema.optional(Schema.Boolean),
    message: Schema.String,
  }
) {}

export const isDisplayAudioError = Schema.is(DisplayAudioError);

/** A closed or declined share picker: nothing went wrong to report. */
export function isDisplayAudioCancel(error: unknown): boolean {
  return isDisplayAudioError(error) && error.cancelled === true;
}

function mapCaptureError(error: AudioCaptureError): Error {
  if (error.cancelled || error.code === "NotAllowedError") {
    return new DisplayAudioError({
      cancelled: true,
      message: "Sharing was cancelled.",
    });
  }
  if (error.code === "InvalidStateError") {
    return new DisplayAudioError({
      message: "Tab audio sharing must start from a click. Try again.",
    });
  }
  if (error.code === "UNSUPPORTED") {
    return new DisplayAudioError({
      message:
        "Tab audio sharing is unavailable. Use desktop Chrome or Edge, or an audio input device.",
    });
  }
  if (error.code === "INVALID_SURFACE") {
    return new DisplayAudioError({
      message:
        "Share a browser tab. Screen and window audio can include this mixer and feed back into it.",
    });
  }
  if (error.code === "NO_AUDIO_TRACK") {
    return new DisplayAudioError({
      message: "No audio was shared. Choose a tab and enable Share tab audio.",
    });
  }
  if (typeof DOMException !== "undefined" && error.code?.endsWith("Error")) {
    return new DOMException(error.message, error.code);
  }
  return new Error(error.message, { cause: error });
}

export function stopCapturedAudio(stream: MediaStream): void {
  for (const track of stream.getTracks()) {
    track.stop();
  }
}

/**
 * Only another tab's audio may be shared. Screen (system) and window audio
 * can contain this page's own output, which the mixer would then play back
 * into the capture: a feedback loop. The options below are hints, so a
 * capture not reported as a browser tab is refused afterwards, including one
 * whose surface is unknown. Only Chromium shares tab audio, and it reports it.
 *
 * Must run before awaiting engine setup, while the user's gesture is active.
 */
export async function requestDisplayAudio(): Promise<MediaStream> {
  // Video is required by the browser's picker and remains owned until sharing
  // ends. Only audio is connected to Web Audio; nothing is recorded or uploaded.
  return await Effect.runPromise(
    kitRequestDisplayAudio({ requireBrowserTab: true }).pipe(
      Effect.catchTags({
        AudioCaptureError: (error) => Effect.fail(mapCaptureError(error)),
      })
    )
  );
}
