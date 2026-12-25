import type { EffectsHost, Player } from "@avoid.quest/media/player";

import type { DjDeckModule } from "@/lib/dj-deck";
import type { NodeEngine, NodeEngineOptions } from "@/lib/node-engine/engine";
import type { SinglePlayback } from "@/lib/single-playback";

import type { setSpeakers } from "./player";
import type { DeckTrack } from "./track";

/** What the rest of Radio asks of the modes. This file has only types of the player, which loads later. */
interface OnPlayer {
  /** From before the DJ screen first shows. */
  decks?: DjDeckModule | undefined;
  /** What plays a patch, from before the Node screen first shows. */
  createNodeEngine?: ((options: NodeEngineOptions) => NodeEngine) | undefined;
  /** From when `createNodeEngine` is there. */
  nodeEffects?: EffectsHost | undefined;
  /** While a mode that plays on it is on. */
  player?: Player<DeckTrack> | undefined;
  /** As long as `player`. */
  setSpeakers?: typeof setSpeakers | undefined;
  /** From before the Single screen first shows. */
  single?: SinglePlayback | undefined;
}

export const onPlayer: OnPlayer = {};
