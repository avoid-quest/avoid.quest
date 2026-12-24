import { captureError } from "@avoid.quest/error";
import { nativeEffects } from "@avoid.quest/media/effects";
import { openDaw } from "@avoid.quest/media/opendaw";
import { createPlayer } from "@avoid.quest/media/player";
import type { Player } from "@avoid.quest/media/player";

import {
  getPlaybackSession,
  playbackSessionsCollection,
} from "@/lib/collections/playback-sessions";
import {
  getAudioSettings,
  getDelaySettings,
  settingsCollection,
} from "@/lib/collections/settings";
import type { DjModeLifecycleWorkflow } from "@/lib/dj-mode-lifecycle-workflow";
import { getMidiControl } from "@/lib/midi";
import type { OutputRoutingSettings } from "@/lib/output-routing.js";
import { getDefaultPlaybackActionContext } from "@/lib/playback-action-context";
import type { PlaybackActionContext } from "@/lib/playback-action-context";

import { djOnPlayer } from "./current";
import { createDecksOnPlayer } from "./decks";
import { midiActionsOf } from "./midi";
import { DECKS } from "./mix";
import { ownEffects } from "./own-effects";
import type { DeckTrack } from "./track";

const decksOnPlayer = createDecksOnPlayer({
  openPlayer: (options) =>
    // The first that can run an effect does: openDAW, or Radio's own where that can't.
    createPlayer({
      ...options,
      effects: [openDaw, ownEffects, nativeEffects],
      onError: (error) => {
        captureError(error, { operation: "djEffects", surface: "ui" });
      },
    }),
});
djOnPlayer.decks = decksOnPlayer.decks;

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

const outputSettings = (): OutputRoutingSettings => {
  const { cueOutputId, mainOutputId } = getAudioSettings();
  return { ...getDelaySettings(), cueOutputId, mainOutputId };
};

/** DJ mode on and off, as the mode manager asks for it. */
export function createDjModeLifecycleWorkflow({
  ctx = getDefaultPlaybackActionContext(),
}: { ctx?: PlaybackActionContext } = {}): DjModeLifecycleWorkflow {
  let stopFollowing: (() => void) | undefined;
  let unbindMidi: (() => void) | undefined;
  return {
    activate: async () => {
      await playbackSessionsCollection.stateWhenReady();
      const session = getPlaybackSession("dj");
      if (!session) {
        throw new Error("DJ playback session is not ready");
      }
      const player = decksOnPlayer.open(session, outputSettings());
      djOnPlayer.player = player;
      unbindMidi = bindMidi(player);
      const settings = settingsCollection.subscribeChanges(() =>
        decksOnPlayer.setOutputs(outputSettings())
      );
      stopFollowing = () => settings.unsubscribe();
    },
    deactivate: () => {
      stopFollowing?.();
      stopFollowing = undefined;
      unbindMidi?.();
      unbindMidi = undefined;
      djOnPlayer.player = undefined;
      decksOnPlayer.close();
      // Speakers may have been set meanwhile, which the other modes hear of from here.
      ctx.lifecycle.mainOutputSettingsApplied = false;
      return Promise.resolve();
    },
  };
}
