import { SeekBar } from "@avoid.quest/ui";

import { formatTime } from "./dj/shared/format-utils";

/** kit's seek bar, with the time and the length always written out below it. */
export function SeekableProgress({
  disabled = false,
  duration,
  position,
  onSeek,
}: {
  /** Keeps the bar's place while its length isn't known. */
  disabled?: boolean;
  duration: number;
  position: number;
  onSeek?: (position: number) => void;
}) {
  return (
    <div className="w-full">
      <SeekBar
        duration={disabled ? undefined : duration}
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
