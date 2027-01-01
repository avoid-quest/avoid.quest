/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers */
import { Button, cn, AudioSlider as Slider } from "@avoid.quest/ui";
import { Volume1Icon, Volume2Icon, VolumeXIcon } from "lucide-react";

const QUIET_VOLUME = 0.5;

export type VolumeControlProps = {
  /** 0–1 */
  volume: number;
  isMuted: boolean;
  onToggleMute: () => void;
  onVolumeChange: (volume: number) => void;
  /** The drag or key press ended, e.g. to take an undo step. */
  onVolumeCommit?: () => void;
  /** Names what the control affects, e.g. "all" reads "Mute all". */
  target?: string;
  /** The browser ignores media volume, so the slider would do nothing. */
  deviceVolume?: boolean;
  className?: string;
};

function VolumeIcon({ volume, isMuted }: { volume: number; isMuted: boolean }) {
  if (isMuted || volume === 0) {
    return <VolumeXIcon />;
  }
  return volume < QUIET_VOLUME ? <Volume1Icon /> : <Volume2Icon />;
}

/** The one mute button + volume slider pair outside the DJ mixer. */
export function VolumeControl({
  volume,
  isMuted,
  onToggleMute,
  onVolumeChange,
  onVolumeCommit,
  target,
  deviceVolume = false,
  className,
}: VolumeControlProps) {
  const suffix = target ? ` ${target}` : "";
  const handleValueChange = ([value]: number[]) => onVolumeChange(value ?? 0);

  return (
    <div className={cn("flex min-w-0 items-center gap-2", className)}>
      <Button
        aria-label={`${isMuted ? "Unmute" : "Mute"}${suffix}`}
        className="text-muted-foreground"
        onClick={onToggleMute}
        size="icon-sm"
        variant="ghost"
      >
        <VolumeIcon isMuted={isMuted} volume={volume} />
      </Button>
      {deviceVolume ? (
        <span className="text-muted-foreground min-w-0 flex-1 truncate text-sm">
          Use device volume
        </span>
      ) : (
        // On Node's canvas, React Flow leaves it to the finger.
        <div className="nopan contents">
          <Slider
            aria-label={`Volume${suffix}`}
            aria-valuetext={`${Math.round((isMuted ? 0 : volume) * 100)}%`}
            className="min-w-0 flex-1"
            defaultValue={[1]}
            max={1}
            min={0}
            onValueChange={handleValueChange}
            onValueCommit={onVolumeCommit}
            step={0.01}
            value={[isMuted ? 0 : volume]}
          />
        </div>
      )}
    </div>
  );
}
