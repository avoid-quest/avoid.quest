import { afterEach, beforeEach, expect, test } from "bun:test";

import {
  createDefaultChannel,
  playbackSessionsCollection,
} from "@/lib/collections/playback-sessions";
import { settingsCollection } from "@/lib/collections/settings";
import type { PlaybackActionContext } from "@/lib/playback-action-context";

import { djOnPlayer } from "./current";
import { createDjModeLifecycleWorkflow } from "./index";

const { decks, midiActions } = djOnPlayer;

beforeEach(async () => {
  await playbackSessionsCollection.stateWhenReady();
  await settingsCollection.stateWhenReady();
  for (const id of playbackSessionsCollection.state.keys()) {
    playbackSessionsCollection.delete(id);
  }
  for (const id of settingsCollection.state.keys()) {
    settingsCollection.delete(id);
  }
  playbackSessionsCollection.insert({
    activeChannelId: null,
    channels: [
      { ...createDefaultChannel("deck-a", "deck-a", 0), pan: 0.3 },
      createDefaultChannel("deck-b", "deck-b", 1),
    ],
    crossfadePosition: 0.2,
    headphoneVolume: 1,
    id: "dj",
    masterVolume: 0.8,
    tempo: 120,
  });
  settingsCollection.insert({
    audio: {
      cueOutputId: "phones",
      delay: { cueDelayMs: 10, mainDelayMs: 0 },
      mainOutputId: "default",
    },
    id: "app-settings",
    player: { mode: "dj", restoreStateOnLoad: true },
  });
  djOnPlayer.decks = decks;
  djOnPlayer.midiActions = midiActions;
});

afterEach(() => {
  // Other tests share this page, and are about the engine of today.
  djOnPlayer.decks = undefined;
  djOnPlayer.midiActions = undefined;
  djOnPlayer.player = undefined;
});

test("DJ mode opens kit's player with what was saved, follows the speakers, and lets go of all", async () => {
  const lifecycle = { mainOutputSettingsApplied: true };
  const workflow = createDjModeLifecycleWorkflow({
    ctx: { lifecycle } as PlaybackActionContext,
  });
  expect(djOnPlayer.player).toBeUndefined();
  expect(djOnPlayer.midiActions?.()).toEqual([]);

  await workflow.activate();
  const { player } = djOnPlayer;
  expect(player?.mix).toMatchObject({
    channels: { "deck-a": { pan: 0.3 } },
    crossfader: 0.2,
    outputs: {
      cue: { delayMs: 10, deviceId: "phones" },
      main: { volume: 0.8 },
    },
  });
  expect(
    djOnPlayer.midiActions?.().some(({ targetId }) => targetId === "deck-b:pan")
  ).toBe(true);

  settingsCollection.update("app-settings", (draft) => {
    if (draft.audio) {
      draft.audio.cueOutputId = "others";
      draft.audio.mainOutputId = "hall";
    }
  });
  expect(player?.mix.outputs).toMatchObject({
    cue: { deviceId: "others" },
    main: { deviceId: "hall", volume: 0.8 },
  });

  await workflow.deactivate();
  expect(djOnPlayer.player).toBeUndefined();
  // Speakers may have been set meanwhile: the other modes read them again.
  expect(lifecycle.mainOutputSettingsApplied).toBe(false);
  const last = player?.mix;
  settingsCollection.update("app-settings", (draft) => {
    if (draft.audio) {
      draft.audio.cueOutputId = null;
    }
  });
  expect(player?.mix).toBe(last);
});
