import { AppError, captureError } from "@avoid.quest/error";
import { OfficialOpenDawRuntime } from "@avoid.quest/media/opendaw";
import type { OfficialOpenDawRuntimeOptions } from "@avoid.quest/media/opendaw";

/** Reports kit's openDAW runtime failures the way Radio's surfaces do. */
function reportOpenDawError(
  error: unknown,
  context: Readonly<Record<string, unknown>> = {}
): void {
  const operation =
    typeof context.operation === "string" ? context.operation : "openDaw";
  captureError(
    operation === "runAudioProcessor"
      ? new AppError({
          category: "playback",
          code: "AUDIO_PROCESSOR_FAILED",
          context: { backend: "official" },
          safeMessage: "Audio worklet processor stopped",
        })
      : error,
    { operation, surface: "ui" }
  );
}

/** Radio's openDAW runtime: kit's, reporting through Radio's error capture. */
export function createOfficialOpenDawRuntime(
  context: AudioContext,
  options: OfficialOpenDawRuntimeOptions = {}
): OfficialOpenDawRuntime {
  return new OfficialOpenDawRuntime(context, {
    onError: reportOpenDawError,
    ...options,
  });
}
