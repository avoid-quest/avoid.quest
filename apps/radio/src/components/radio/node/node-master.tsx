/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers */
import { Button, cn, LevelMeter } from "@avoid.quest/ui";
import { useEffect, useState } from "react";

import { VolumeControl } from "@/components/audio/volume-control";
import {
  getAudioContextManager,
  resumeAudioContext,
} from "@/lib/audio/playback/audio-context";
import { MASTER, useLevel } from "@/lib/hooks/use-level";
import { useNodeMaster } from "@/lib/hooks/use-node-session";

function readContextState(): string | null {
  return getAudioContextManager().contextState;
}

function useAudioContextState(): string | null {
  const [state, setState] = useState(readContextState);
  useEffect(
    () =>
      getAudioContextManager().onStateChange(() =>
        setState(readContextState())
      ),
    []
  );
  return state;
}

/** How loud everything is, after the master volume. */
function MasterMeter() {
  const read = useLevel(MASTER);
  return (
    <div title="Master level">
      <LevelMeter label="Master level" orientation="horizontal" read={read} />
    </div>
  );
}

/** Resume, while the browser holds the audio back. */
export function NodeResume({ className }: { className?: string }) {
  const { playingCount } = useNodeMaster();
  const contextState = useAudioContextState();
  const needsResume =
    contextState === "interrupted" ||
    (contextState === "suspended" && playingCount > 0);
  const handleResume = () => {
    resumeAudioContext().catch((error: unknown) => {
      console.warn("[NodeMode] Could not resume audio", error);
    });
  };
  return needsResume ? (
    <Button
      className={className}
      onClick={handleResume}
      size="sm"
      variant="secondary"
    >
      Resume audio
    </Button>
  ) : null;
}

/**
 * The main bus controls shared by Speakers and the phone: master volume
 * and mute, a meter while anything plays, and Resume when the browser
 * interrupted the audio. Kept free of React Flow for the phone controls.
 */
export function NodeMasterControls({ className }: { className?: string }) {
  const {
    masterMuted,
    masterVolume,
    playingCount,
    setMasterVolume,
    toggleMasterMute,
  } = useNodeMaster();

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <VolumeControl
        isMuted={masterMuted}
        onToggleMute={toggleMasterMute}
        onVolumeChange={setMasterVolume}
        target="all"
        volume={masterVolume}
      />
      {playingCount > 0 ? <MasterMeter /> : null}
      <NodeResume className="w-full" />
    </div>
  );
}
