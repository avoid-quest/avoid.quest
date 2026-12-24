import type { Player } from "@avoid.quest/media/player";

import type { DjDeckModuleWithPendingTrack } from "@/lib/dj-deck";
import type { createNodeEngine } from "@/lib/node-engine/engine";

import type { setSpeakers } from "./player";
import type { SingleOnPlayer } from "./single";
import type { DeckTrack } from "./track";

/**
 * What the rest of Radio asks of the modes on kit's player. All of it stays undefined while
 * `isOnPlayer` says no, and nothing of the player is loaded: this file has only types of it.
 */
interface OnPlayer {
  /** From before the DJ screen first shows. */
  decks?: DjDeckModuleWithPendingTrack | undefined;
  /** What plays a patch, from before the Node screen first shows. */
  createNodeEngine?: typeof createNodeEngine | undefined;
  /** While a mode that plays on it is on. */
  player?: Player<DeckTrack> | undefined;
  /** As long as `player`. */
  setSpeakers?: typeof setSpeakers | undefined;
  /** From before the Single screen first shows. */
  single?: SingleOnPlayer | undefined;
}

export const onPlayer: OnPlayer = {};
