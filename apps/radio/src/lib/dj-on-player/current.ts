import type { Player } from "@avoid.quest/media/player";

import type { DjDeckModuleWithPendingTrack } from "@/lib/dj-deck";

import type { DeckTrack } from "./track";

/**
 * What the rest of Radio asks for DJ mode on kit's player. Both stay undefined while `isDjOnPlayer`
 * says no, and nothing of the player is loaded: this file has only types of it.
 */
interface DjOnPlayer {
  /** From before the DJ screen first shows. */
  decks?: DjDeckModuleWithPendingTrack | undefined;
  /** While DJ mode is on. */
  player?: Player<DeckTrack> | undefined;
}

export const djOnPlayer: DjOnPlayer = {};
