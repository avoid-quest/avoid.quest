import { AppError } from "@avoid.quest/error";
import type { RecognizedSong } from "@avoid.quest/media/recognize";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { AudioManager } from "@/lib/audio";
import { shouldUseNativeSinglePlayback } from "@/lib/collections/settings";
import type { useAudioSettings } from "@/lib/hooks/use-settings";
import { createRecognitionController } from "@/lib/recognize/controller";
import type { RecognitionPhase } from "@/lib/recognize/controller";

const SHAZAM_TOAST_DURATION_MS = 15_000;

export type SongRecognition = {
  /** The sound to identify; `null` while nothing plays. */
  readonly soundId: string | null;
  readonly available: boolean;
  readonly phase: RecognitionPhase;
  readonly onToggle: () => void;
};

function hasWebAudioCapture(soundId: string | null): boolean {
  return (
    soundId !== null &&
    typeof globalThis.AudioWorkletNode === "function" &&
    AudioManager.getInstance().getPreFaderNode(soundId) !== null
  );
}

async function identify(
  soundId: string,
  signal: AbortSignal,
  onPhase: (phase: RecognitionPhase) => void
) {
  // Capture runs in the browser only; keep the ?url worklet asset out of the
  // Worker bundle so Wrangler never inspects its external sourceMappingURL.
  if (import.meta.env.SSR) {
    return null;
  }
  const [{ identifySong }, { default: workletUrl }] = await Promise.all([
    import("@/lib/recognize/client"),
    // A real file: some browsers reject data: URLs for worklet modules.
    import("@avoid.quest/media/worklets/pcm-capture.js?url&no-inline"),
  ]);
  return await identifySong({
    onPhase,
    signal,
    // Listens before the channel fader, so a quiet or muted channel still works.
    source: AudioManager.getInstance().getPreFaderNode(soundId),
    workletUrl,
  });
}

function showSong(song: RecognizedSong | null) {
  if (!song) {
    toast("No match found", {
      description: "Try again while music is playing.",
    });
    return;
  }
  const { url } = song;
  toast.success(song.title, {
    action: url
      ? {
          label: "Shazam",
          onClick: () => {
            window.open(url, "_blank", "noopener,noreferrer");
          },
        }
      : undefined,
    description:
      [song.artist, song.album].filter(Boolean).join(" — ") || undefined,
    duration: SHAZAM_TOAST_DURATION_MS,
  });
}

function showError(error: unknown) {
  if (!(error instanceof AppError)) {
    toast.error("Couldn't identify this song. Try again.");
  } else if (error.category !== "cancellation") {
    toast.error(error.safeMessage);
  }
}

/**
 * One identification attempt per player, shared by every panel that shows
 * the button, so a layout change never starts a second capture. Null while
 * Single plays natively: nothing can listen to that, so there is no button.
 */
export function useSongRecognition(
  soundId: string | null,
  audioSettings: ReturnType<typeof useAudioSettings>
): SongRecognition | null {
  const [phase, setPhase] = useState<RecognitionPhase>("idle");
  const [controller] = useState(() =>
    createRecognitionController({
      identify,
      onError: showError,
      onPhase: setPhase,
      onResult: showSong,
    })
  );

  // A new or stopped sound cancels the attempt for the old one.
  useEffect(() => () => controller.cancel(), [controller, soundId]);

  if (shouldUseNativeSinglePlayback(audioSettings)) {
    return null;
  }
  return {
    available: hasWebAudioCapture(soundId),
    onToggle: () => {
      void controller.toggle(soundId);
    },
    phase,
    soundId,
  };
}
