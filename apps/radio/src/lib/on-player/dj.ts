import type { Player } from "@avoid.quest/media/player";

import { onPageLeave } from "@/lib/collections/node-session-persistence";
import {
  getPlaybackSession,
  playbackSessionsCollection,
} from "@/lib/collections/playback-sessions";
import type { DjModeLifecycleWorkflow } from "@/lib/dj-mode-lifecycle-workflow";
import { getMidiControl } from "@/lib/midi";
import { getDefaultPlaybackActionContext } from "@/lib/playback-action-context";
import type { PlaybackActionContext } from "@/lib/playback-action-context";

import { onPlayer } from "./current";
import { createDecksOnPlayer } from "./decks";
import { midiActionsOf } from "./midi";
import { DECKS } from "./mix";
import { followSpeakers, lendPlayer, speakerSettings } from "./player";
import type { DeckTrack } from "./track";

const decksOnPlayer = createDecksOnPlayer({ openPlayer: lendPlayer });
onPlayer.decks = decksOnPlayer.decks;

/** Lets a controller move the decks and their effects, those that come later too, until you call what it gives. */
const bindMidi = (player: Player<DeckTrack>): (() => void) => {
  const bound = getMidiControl().bindActions();
  let last: readonly unknown[] | undefined;
  const follow = (): void => {
    const now = DECKS.map((deckId) => player.mix.channels[deckId]?.effects);
    if (!last || now.some((effects, at) => effects !== last?.[at])) {
      last = now;
      bound.update(midiActionsOf(player, decksOnPlayer.decks));
    }
  };
  follow();
  const stop = player.subscribe(follow);
  return () => {
    stop();
    bound.dispose();
  };
};

/** DJ mode on and off, as the mode manager asks for it. */
export function createDjModeLifecycleWorkflow({
  ctx = getDefaultPlaybackActionContext(),
}: { ctx?: PlaybackActionContext } = {}): DjModeLifecycleWorkflow {
  let stopFollowing: (() => void) | undefined;
  return {
    activate: async () => {
      await playbackSessionsCollection.stateWhenReady();
      const session = getPlaybackSession("dj");
      if (!session) {
        throw new Error("DJ playback session is not ready");
      }
      const unbindMidi = bindMidi(
        decksOnPlayer.open(session, speakerSettings())
      );
      const stopSpeakers = followSpeakers(decksOnPlayer.setOutputs);
      const stopKeeping = onPageLeave(decksOnPlayer.keep);
      stopFollowing = () => {
        stopKeeping();
        stopSpeakers();
        unbindMidi();
      };
    },
    deactivate: () => {
      decksOnPlayer.keep();
      stopFollowing?.();
      stopFollowing = undefined;
      decksOnPlayer.close();
      // Speakers may have been set meanwhile, which the other modes hear of from here.
      ctx.lifecycle.mainOutputSettingsApplied = false;
      return Promise.resolve();
    },
  };
}
