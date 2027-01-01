import type { TrackProgress } from "@/lib/hooks/track-progress-state";

import { modes } from "./current";

function deckOf(soundId: string): string | undefined {
  const { channels = {} } = modes.player?.state ?? {};
  return Object.keys(channels).find((id) => channels[id]?.item?.id === soundId);
}

export function getDeckProgress(soundId: string): TrackProgress | null {
  const { player } = modes;
  const deckId = deckOf(soundId);
  if (!player || deckId === undefined) {
    return null;
  }
  const position = player.time(deckId);
  const duration = player.state.channels[deckId]?.duration;
  return duration === undefined && position === 0
    ? null
    : { duration: duration ?? Number.POSITIVE_INFINITY, position };
}

export function getDeckSound(soundId: string) {
  const { player } = modes;
  const deckId = deckOf(soundId);
  return player && deckId !== undefined ? { deckId, player } : null;
}
