import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";

import { edit } from "@avoid.quest/media/player";

import { createDefaultEffectConfig } from "@/lib/audio";
// biome-ignore lint/performance/noNamespaceImport: this test leaves the page by hand.
import * as persistence from "@/lib/collections/node-session-persistence";
import {
  createDefaultChannel,
  getPlaybackChannel,
  playbackSessionsCollection,
  updatePlaybackChannel,
} from "@/lib/collections/playback-sessions";
import { settingsCollection } from "@/lib/collections/settings";
// biome-ignore lint/performance/noNamespaceImport: swap only what a controller moves.
import * as midi from "@/lib/midi";
import type { MidiAction } from "@/lib/midi/types";
import type { PlaybackActionContext } from "@/lib/playback-action-context";

import { onPlayer } from "./current";
import { createDjModeLifecycleWorkflow } from "./dj";
import { forgetDesk } from "./kept-desk";

const { decks } = onPlayer;

beforeEach(async () => {
  // What another test file still had to save would come over the rows below.
  persistence.flushPlaybackSessionWrites();
  forgetDesk();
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
      {
        ...createDefaultChannel("deck-a", "deck-a", 0),
        effects: [createDefaultEffectConfig("maximizer", "saved", 0)],
        pan: 0.3,
      },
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
  onPlayer.decks = decks;
});

afterEach(() => {
  // Other tests share this page, and are about the engine of today.
  onPlayer.decks = undefined;
  onPlayer.player = undefined;
});

test("DJ mode opens kit's player with what was saved, follows the speakers, and lets go of all", async () => {
  const lifecycle = { mainOutputSettingsApplied: true };
  const workflow = createDjModeLifecycleWorkflow({
    ctx: { lifecycle } as PlaybackActionContext,
  });
  expect(onPlayer.player).toBeUndefined();

  await workflow.activate();
  const { player } = onPlayer;
  expect(player?.mix).toMatchObject({
    channels: { "deck-a": { pan: 0.3 } },
    crossfader: 0.2,
    outputs: {
      cue: { delayMs: 10, deviceId: "phones" },
      main: { volume: 0.8 },
    },
  });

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
  expect(onPlayer.player).toBeUndefined();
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

test("a controller moves the decks and their effects from when DJ mode is on, whatever the screen does", async () => {
  let targets: readonly string[] = [];
  const dispose = mock(() => undefined);
  const update = mock((actions: readonly MidiAction[]) => {
    targets = actions.map(({ targetId }) => targetId);
  });
  const getControl = spyOn(midi, "getMidiControl").mockReturnValue({
    bindActions: () => ({ dispose, update }),
  } as unknown as ReturnType<typeof midi.getMidiControl>);
  try {
    const workflow = createDjModeLifecycleWorkflow();
    await workflow.activate();
    expect(targets).toContain("deck-b:pan");
    expect(targets).toContain("deck-a:effect:saved:enabled");

    const { player } = onPlayer;
    player?.set("deck-b:pan", 0.5);
    expect(update).toHaveBeenCalledTimes(1);
    player?.change((mix) =>
      edit(mix, "deck-b", {
        effects: [createDefaultEffectConfig("maximizer", "later", 0)],
      })
    );
    expect(targets).toContain("deck-b:effect:later:enabled");

    await workflow.deactivate();
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(2);
  } finally {
    getControl.mockRestore();
  }
});

test("a song goes on where it was when the page was left", async () => {
  updatePlaybackChannel("dj", "deck-a", (deck) => {
    deck.position = 42;
  });
  const listening = spyOn(persistence, "onPageLeave");
  const workflow = createDjModeLifecycleWorkflow({
    ctx: { lifecycle: {} } as PlaybackActionContext,
  });
  await workflow.activate();
  const { player } = onPlayer;
  if (!player) {
    throw new Error("DJ mode has no player");
  }
  expect(player.mix.channels["deck-a"]?.startAt).toBe(42);

  const leavePage = listening.mock.calls[0]?.[0];
  let second = 0;
  spyOn(player, "save").mockImplementation(() =>
    edit(player.mix, "deck-a", { startAt: second })
  );
  // The later one is written at once, too: the page may be gone in a moment.
  for (second of [50, 51]) {
    leavePage?.();
    persistence.flushPlaybackSessionWrites();
    await Bun.sleep(0);
    expect(getPlaybackChannel("dj", "deck-a")?.position).toBe(second);
    expect(playbackSessionsCollection.state.get("dj")).toMatchObject({
      $hasPendingWrites: false,
    });
  }
  expect(getPlaybackChannel("dj", "deck-b")?.position).toBeUndefined();

  // Another mode comes on.
  second = 52;
  await workflow.deactivate();
  expect(getPlaybackChannel("dj", "deck-a")?.position).toBe(52);
  mock.restore();
});
