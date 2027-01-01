import { cn, LevelMeter } from "@avoid.quest/ui";

import { VolumeControl } from "@/components/audio/volume-control";
import { useNodeMaster } from "@/lib/hooks/use-node-session";
import { MASTER, levelReader } from "@/lib/player/level";

function MasterMeter() {
  const read = levelReader(MASTER);
  return (
    <div title="Master level">
      <LevelMeter label="Master level" orientation="horizontal" read={read} />
    </div>
  );
}

export function NodeMasterControls({ className }: { className?: string }) {
  const {
    masterMuted,
    masterVolume,
    playingCount,
    setMasterVolume,
    toggleMasterMute,
  } = useNodeMaster();
  const isAnyPlaying = playingCount > 0;

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <VolumeControl
        isMuted={masterMuted}
        onToggleMute={toggleMasterMute}
        onVolumeChange={setMasterVolume}
        target="all"
        volume={masterVolume}
      />
      {isAnyPlaying ? <MasterMeter /> : null}
    </div>
  );
}
