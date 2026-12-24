import { useEffect, useRef } from "react";

import { AudioManager } from "@/lib/audio";
import type { MeterLevel } from "@/lib/audio/manager/meter-service";
import { getAudioContextManager } from "@/lib/audio/playback/audio-context";
import type { DeckId } from "@/lib/dj-deck";
import { djOnPlayer } from "@/lib/dj-on-player/current";

/** Everything that plays, after the master volume. */
export const MASTER = "master";

/**
 * What a `LevelMeter` reads: how loud a sound is after its fader, or `MASTER`. It is measured only
 * while the component is there, and React renders nothing for it.
 */
export function useLevel(soundId: string | null): () => MeterLevel | undefined {
  const latest = useRef<MeterLevel | undefined>(undefined);
  useEffect(() => {
    if (!soundId) {
      return;
    }
    const audio = AudioManager.getInstance();
    const hear = (level: MeterLevel) => {
      latest.current = level;
    };
    const stop =
      soundId === MASTER
        ? audio.subscribeMasterMeter(hear)
        : audio.subscribeMeter(soundId, hear);
    return () => {
      stop();
      latest.current = undefined;
    };
  }, [soundId]);
  // An audio context that stands still sends no levels, and the last one would stay.
  return () =>
    getAudioContextManager().state === "running" ? latest.current : undefined;
}

const louderOf = (
  a: MeterLevel | undefined,
  b: MeterLevel | undefined
): MeterLevel | undefined =>
  a && b
    ? {
        leftPeak: Math.max(a.leftPeak, b.leftPeak),
        leftRms: Math.max(a.leftRms, b.leftRms),
        rightPeak: Math.max(a.rightPeak, b.rightPeak),
        rightRms: Math.max(a.rightRms, b.rightRms),
      }
    : (a ?? b);

/**
 * The same for DJ mode, of a deck or its main speaker. Kit's player knows it without being asked to
 * measure, once DJ mode is on: the screen can be there before.
 */
export function useDeskLevel(
  id: DeckId | "main",
  soundId: string | null
): () => MeterLevel | undefined {
  const isOnPlayer = djOnPlayer.decks !== undefined;
  const read = useLevel(isOnPlayer ? null : soundId);
  if (!isOnPlayer) {
    return read;
  }
  return () => {
    const { player } = djOnPlayer;
    const level = player?.level(id);
    // A microphone goes past the delay of the main speaker, by an output of its own.
    return id === "main" ? louderOf(level, player?.level("direct")) : level;
  };
}
