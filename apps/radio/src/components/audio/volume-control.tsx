import { Button, cn, AudioSlider as Slider } from "@avoid.quest/ui";
import { Volume1Icon, Volume2Icon, VolumeXIcon } from "lucide-react";

const QUIET_VOLUME = 0.5;

export type VolumeControlProps = {
  volume: number;
  isMuted: boolean;
  onToggleMute: () => void;
  onVolumeChange: (volume: number) => void;
  onVolumeCommit?: () => void;
  target?: string;
  deviceVolume?: boolean;
  className?: string;
};

function VolumeIcon({ volume, isMuted }: { volume: number; isMuted: boolean }) {
  if (isMuted || volume === 0) {
    return <VolumeXIcon />;
  }
  return volume < QUIET_VOLUME ? <Volume1Icon /> : <Volume2Icon />;
}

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
        onClick={onToggleMute}
        size="icon-sm"
        tone="muted"
        variant="ghost"
      >
        <VolumeIcon isMuted={isMuted} volume={volume} />
      </Button>
      {deviceVolume ? (
        <span className="text-muted-foreground min-w-0 flex-1 truncate text-sm">
          Use device volume
        </span>
      ) : (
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
