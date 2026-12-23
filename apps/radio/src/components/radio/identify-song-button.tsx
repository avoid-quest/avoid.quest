import { Button, Spinner } from "@avoid.quest/ui";
import { AudioLinesIcon } from "lucide-react";

import type { SongRecognition } from "@/lib/hooks/use-song-recognition";
import type { RecognitionPhase } from "@/lib/recognize/controller";

type IdentifySongButtonProps = {
  recognition: SongRecognition;
  className?: string;
};

const LABELS: Record<RecognitionPhase, string> = {
  identifying: "Identifying song… (select to cancel)",
  idle: "Identify song",
  listening: "Listening… (select to cancel)",
};

/**
 * Listens to the playing station for a few seconds and names the song in a
 * toast. Selecting it again cancels.
 */
export function IdentifySongButton({
  recognition: { available, onToggle, phase, soundId },
  className,
}: IdentifySongButtonProps) {
  const busy = phase !== "idle";
  const label = available
    ? LABELS[phase]
    : "Song identification requires Web Audio playback";

  return (
    <Button
      aria-label={busy ? LABELS[phase] : "Identify song"}
      className={className}
      disabled={!(available || busy)}
      onClick={onToggle}
      size="icon"
      title={soundId ? label : "Play a station to identify songs"}
      variant="ghost"
    >
      {busy ? (
        <Spinner aria-hidden="true" className="size-4" />
      ) : (
        <AudioLinesIcon aria-hidden="true" className="size-4" />
      )}
    </Button>
  );
}
