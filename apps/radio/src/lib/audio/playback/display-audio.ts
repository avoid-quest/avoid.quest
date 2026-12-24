import type { AudioCaptureError } from "@avoid.quest/media";
import { requestDisplayAudio as kitRequestDisplayAudio } from "@avoid.quest/media/playback";
import { Effect } from "effect";

export const BROWSER_AUDIO_SOURCES = [
  { id: "browser-audio", name: "Browser tab audio", url: "" },
  { id: "radio-shows", name: "Radio episodes / shows", url: "" },
] as const;

/** Whether this browser can share another tab's audio. Phones and tablets can't. */
export function canShareTabAudio(): boolean {
  return (
    typeof globalThis.navigator?.mediaDevices?.getDisplayMedia === "function"
  );
}

export type BrowserAudioSource = (typeof BROWSER_AUDIO_SOURCES)[number]["id"];

/** A sharing failure whose message is written for the user as it is. */
// @effect-diagnostics-next-line extendsNativeError:off -- UI display-audio error thrown across Promise boundary outside Effect
export class DisplayAudioError extends Error {
  /** The user closed the picker or declined to share. */
  readonly cancelled: boolean;

  constructor(message: string, { cancelled = false } = {}) {
    super(message);
    this.name = "DisplayAudioError";
    this.cancelled = cancelled;
  }
}

/** A closed or declined share picker: nothing went wrong to report. */
export function isDisplayAudioCancel(error: unknown): boolean {
  return error instanceof DisplayAudioError && error.cancelled;
}

/** A failed capture, worded for the listener. */
export function mapCaptureError(error: AudioCaptureError): Error {
  if (error.cancelled) {
    return new DisplayAudioError("Sharing was cancelled.", { cancelled: true });
  }
  if (error.code === "USER_GESTURE_REQUIRED") {
    return new DisplayAudioError(
      "Tab audio sharing must start from a click. Try again."
    );
  }
  if (error.code === "UNSUPPORTED") {
    return new DisplayAudioError(
      "Tab audio sharing is unavailable. Use desktop Chrome or Edge, or an audio input device."
    );
  }
  if (error.code === "INVALID_SURFACE") {
    return new DisplayAudioError(
      "Share a browser tab. Screen and window audio can include this mixer and feed back into it."
    );
  }
  if (error.code === "NO_AUDIO_TRACK") {
    return new DisplayAudioError(
      "No audio was shared. Choose a tab and enable Share tab audio."
    );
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
