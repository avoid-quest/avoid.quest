import type { RecognizedSong } from "@avoid.quest/media/recognize";

export type RecognitionPhase = "idle" | "listening" | "identifying";

export type RecognitionControllerOptions = {
  readonly identify: (
    soundId: string,
    signal: AbortSignal,
    onPhase: (phase: RecognitionPhase) => void
  ) => Promise<RecognizedSong | null>;
  readonly onPhase: (phase: RecognitionPhase) => void;
  readonly onResult: (song: RecognizedSong | null) => void;
  readonly onError: (error: unknown) => void;
};

/**
 * Owns the one identification attempt a player may run. `toggle` starts an
 * attempt, or cancels the running one, so no caller can start a second.
 */
export function createRecognitionController(
  options: RecognitionControllerOptions
) {
  let current: AbortController | null = null;

  const toggle = async (soundId: string | null): Promise<void> => {
    if (current) {
      current.abort();
      return;
    }
    if (!soundId) {
      return;
    }
    const controller = new AbortController();
    current = controller;
    options.onPhase("listening");
    try {
      options.onResult(
        await options.identify(soundId, controller.signal, options.onPhase)
      );
    } catch (error) {
      options.onError(error);
    } finally {
      current = null;
      options.onPhase("idle");
    }
  };

  return {
    cancel: () => current?.abort(),
    isBusy: () => current !== null,
    toggle,
  };
}
