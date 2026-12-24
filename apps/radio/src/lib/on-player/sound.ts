import type { TrackProgress } from "@/lib/hooks/track-progress-state";

import { onPlayer } from "./current";

/** The deck that `soundId` is on, while DJ mode plays on kit's player. */
function deckOf(soundId: string): string | undefined {
  const { channels = {} } = onPlayer.player?.state ?? {};
  return Object.keys(channels).find((id) => channels[id]?.item?.id === soundId);
}

/** Where a deck is in its track, and how long that is. */
export function getDeckProgress(soundId: string): TrackProgress | null {
  const { player } = onPlayer;
  const deckId = deckOf(soundId);
  if (!player || deckId === undefined) {
    return null;
  }
  const position = player.time(deckId);
  const duration = player.state.channels[deckId]?.duration;
  // Without a length it never ends, or nothing of it is there yet.
  return duration === undefined && position === 0
    ? null
    : { duration: duration ?? Number.POSITIVE_INFINITY, position };
}

/** The player and its deck, for whoever wants to hear `soundId`. */
export function getDeckSound(soundId: string) {
  const { player } = onPlayer;
  const deckId = deckOf(soundId);
  return player && deckId !== undefined ? { deckId, player } : null;
}
