import type { Player } from "@avoid.quest/media/player";

import { onPageLeave } from "@/lib/collections/node-session-persistence";
import {
  getPlaybackSession,
  playbackSessionsCollection,
} from "@/lib/collections/playback-sessions";
import { getMidiControl } from "@/lib/midi";

import { modes } from "./current";
import { createDecks } from "./decks";
import { midiActionsOf } from "./midi";
import { DECKS } from "./mix";
import { followSpeakers, lendPlayer, speakerSettings } from "./player";
import type { DeckTrack } from "./track";

const djDecks = createDecks({ openPlayer: lendPlayer });
modes.decks = djDecks.decks;

/** Lets a controller move the decks and their effects, those that come later too, until you call what it gives. */
const bindMidi = (player: Player<DeckTrack>): (() => void) => {
  const bound = getMidiControl().bindActions();
  let last: readonly unknown[] | undefined;
  const follow = (): void => {
    const now = DECKS.map((deckId) => player.mix.channels[deckId]?.effects);
    if (!last || now.some((effects, at) => effects !== last?.[at])) {
      last = now;
      bound.update(midiActionsOf(player, djDecks.decks));
    }
  };
  follow();
  const stop = player.subscribe(follow);
  return () => {
    stop();
    bound.dispose();
  };
};

type DjModeLifecycleWorkflow = {
  activate: () => Promise<void>;
  deactivate: () => Promise<void>;
};

/** DJ mode on and off, as the mode manager asks for it. */
export function createDjModeLifecycleWorkflow(): DjModeLifecycleWorkflow {
  let stopFollowing: (() => void) | undefined;
  return {
    activate: async () => {
      await playbackSessionsCollection.stateWhenReady();
      const session = getPlaybackSession("dj");
      if (!session) {
        throw new Error("DJ playback session is not ready");
      }
      const unbindMidi = bindMidi(djDecks.open(session, speakerSettings()));
      const stopSpeakers = followSpeakers(djDecks.setOutputs);
      const stopKeeping = onPageLeave(djDecks.keep);
      stopFollowing = () => {
        stopKeeping();
        stopSpeakers();
        unbindMidi();
      };
    },
    deactivate: () => {
      djDecks.keep();
      stopFollowing?.();
      stopFollowing = undefined;
      djDecks.close();
      return Promise.resolve();
    },
  };
}
