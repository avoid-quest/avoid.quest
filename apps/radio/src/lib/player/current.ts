import type { EffectsHost, Player } from "@avoid.quest/media/player";
import { Store } from "@tanstack/react-store";

import type { Radio } from "@/lib/audio";
import type { DjDeckModule } from "@/lib/dj-deck";
import type { OnAir } from "@/lib/metadata/display";
import type { ModeTransitionSnapshot } from "@/lib/mode-lifecycle-manager";
import type { NodeEngine, NodeEngineOptions } from "@/lib/node-engine/engine";
import type { SinglePlayback } from "@/lib/single-playback";

import type { setSpeakers } from "./player";
import type { DeckTrack } from "./track";

interface Modes {
  decks?: DjDeckModule | undefined;
  createNodeEngine?: ((options: NodeEngineOptions) => NodeEngine) | undefined;
  nodeEffects?: EffectsHost | undefined;
  player?: Player<DeckTrack> | undefined;
  setSpeakers?: typeof setSpeakers | undefined;
  tellOnAir?: ((radio: Radio, now: OnAir | null) => void) | undefined;
  single?: SinglePlayback | undefined;
}

export const playerStore = new Store<Modes["player"]>(undefined);

export const modes: Modes = {
  get player() {
    return playerStore.state;
  },
  set player(player) {
    playerStore.setState(() => player);
  },
};

export const pausePlayer = (): void => modes.player?.pause();

export const modeTransitionStore = new Store<ModeTransitionSnapshot>({
  currentMode: null,
  error: null,
  phase: "inactive",
  requestedMode: null,
});

export const leadStore = new Store<{
  readonly isPlaying: boolean;
  readonly radio: Radio | null;
}>({ isPlaying: false, radio: null });
