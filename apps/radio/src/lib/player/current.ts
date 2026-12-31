import type { EffectsHost, Player } from "@avoid.quest/media/player";
import { Store } from "@tanstack/react-store";

import type { Radio } from "@/lib/audio";
import type { DjDeckModule } from "@/lib/dj-deck";
import type { OnAir } from "@/lib/metadata/display";
import type { NodeEngine, NodeEngineOptions } from "@/lib/node-engine/engine";
import type { SinglePlayback } from "@/lib/single-playback";

import type { setSpeakers } from "./player";
import type { DeckTrack } from "./track";

/** What the rest of Radio asks of the modes. This file has only types of the player, which loads later. */
interface Modes {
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
  /** What is on at the one that is heard, for the lock screen. As long as `player`. */
  tellOnAir?: ((radio: Radio, now: OnAir | null) => void) | undefined;
  /** From before the Single screen first shows. */
  single?: SinglePlayback | undefined;
}

/** `modes.player`, for a screen that is open when it comes or goes. */
export const playerStore = new Store<Modes["player"]>(undefined);

export const modes: Modes = {
  get player() {
    return playerStore.state;
  },
  set player(player) {
    playerStore.setState(() => player);
  },
};

/** What one hears, or the loudest of it, whichever mode plays it: the lock screen shows this one. */
export const leadStore = new Store<{
  readonly isPlaying: boolean;
  readonly radio: Radio | null;
}>({ isPlaying: false, radio: null });
