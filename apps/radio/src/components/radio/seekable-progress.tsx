import { SeekBar } from "@avoid.quest/ui";

import { formatTime } from "./dj/shared/format-utils";

export function SeekableProgress({
  disabled = false,
  duration,
  position,
  onSeek,
}: {
  disabled?: boolean;
  duration: number;
  position: number;
  onSeek?: (position: number) => void;
}) {
  return (
    <div className="w-full">
      <SeekBar
        disabled={disabled}
        duration={duration}
        label="Seek position"
        onSeek={(second) => onSeek?.(second)}
        time={() => position}
      />
      <div className="text-muted-foreground text-2xs flex justify-between font-mono tabular-nums">
        <span>{formatTime(position)}</span>
        <span>{duration > 0 ? formatTime(duration) : "–:––"}</span>
      </div>
    </div>
  );
}
