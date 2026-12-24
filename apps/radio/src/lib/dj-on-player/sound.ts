import type { TrackProgress } from "@/lib/hooks/track-progress-state";

import { djOnPlayer } from "./current";

/** The deck that `soundId` is on, while DJ mode plays on kit's player. */
function deckOf(soundId: string): string | undefined {
  const { channels = {} } = djOnPlayer.player?.state ?? {};
  return Object.keys(channels).find((id) => channels[id]?.item?.id === soundId);
}

/** Where a deck is in its track, and how long that is. */
export function getDeckProgress(soundId: string): TrackProgress | null {
  const { player } = djOnPlayer;
  const deckId = deckOf(soundId);
  return player && deckId !== undefined
    ? {
        // As an element says it of what never ends.
        duration:
          player.state.channels[deckId]?.duration ?? Number.POSITIVE_INFINITY,
        position: player.time(deckId),
      }
    : null;
}

/** The player and its deck, for whoever wants to hear `soundId`. */
export function getDeckSound(soundId: string) {
  const { player } = djOnPlayer;
  const deckId = deckOf(soundId);
  return player && deckId !== undefined ? { deckId, player } : null;
}
