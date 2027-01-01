import { SeekBar } from "@avoid.quest/ui";

import { formatTime } from "./dj/shared/format-utils";

/** kit's seek bar, with the time and the length always written out below it. */
export function SeekableProgress({
  disabled = false,
  duration,
  position,
  onSeek,
}: {
  /** Nobody can seek: the track isn't open yet, or nobody knows how long it is. */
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
