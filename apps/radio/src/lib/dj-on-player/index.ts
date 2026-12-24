import { captureError } from "@avoid.quest/error";
import { nativeEffects } from "@avoid.quest/media/effects";
import { openDaw } from "@avoid.quest/media/opendaw";
import { createPlayer } from "@avoid.quest/media/player";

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
import type { OutputRoutingSettings } from "@/lib/output-routing.js";
import { getDefaultPlaybackActionContext } from "@/lib/playback-action-context";
import type { PlaybackActionContext } from "@/lib/playback-action-context";

import { djOnPlayer } from "./current";
import { createDecksOnPlayer } from "./decks";
import { midiActionsOf } from "./midi";
import { ownEffects } from "./own-effects";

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
djOnPlayer.midiActions = () =>
  djOnPlayer.player
    ? midiActionsOf(djOnPlayer.player, decksOnPlayer.decks)
    : [];

const outputSettings = (): OutputRoutingSettings => {
  const { cueOutputId, mainOutputId } = getAudioSettings();
  return { ...getDelaySettings(), cueOutputId, mainOutputId };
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
      djOnPlayer.player = decksOnPlayer.open(session, outputSettings());
      const settings = settingsCollection.subscribeChanges(() =>
        decksOnPlayer.setOutputs(outputSettings())
      );
      stopFollowing = () => settings.unsubscribe();
    },
    deactivate: () => {
      stopFollowing?.();
      stopFollowing = undefined;
      djOnPlayer.player = undefined;
      decksOnPlayer.close();
      // Speakers may have been set meanwhile, which the other modes hear of from here.
      ctx.lifecycle.mainOutputSettingsApplied = false;
      return Promise.resolve();
    },
  };
}
