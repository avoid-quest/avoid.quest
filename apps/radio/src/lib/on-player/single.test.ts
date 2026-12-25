import {
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";

import { AudioPlaybackError } from "@avoid.quest/media";
import { set } from "@avoid.quest/media/player";

import type { Radio } from "@/lib/audio";
import { flushPlaybackSessionWrites } from "@/lib/collections/node-session-persistence";
import {
  createDefaultChannel,
  getPlaybackSession,
  playbackSessionsCollection,
  updatePlaybackSession,
} from "@/lib/collections/playback-sessions";
import { settingsCollection } from "@/lib/collections/settings";
import { getSinglePlayback } from "@/lib/single-playback";
import {
  getPlaybackChannelRuntime,
  resetAllPlaybackRuntime,
} from "@/lib/stores/playback-runtime-store";

import { onPlayer } from "./current";
import { openFake } from "./fake-player";
import { createSingleOnPlayer } from "./single";

const { single: singleOfThePage } = onPlayer;

const station = (id: string, more: Partial<Radio> = {}): Radio => ({
  id,
  name: `Station ${id}`,
  streamUrl: `https://radio.example/${id}.mp3`,
  ...more,
});
const tube = station("tube", {
  platformMetadata: {
    itemType: "video",
    platform: "youtube",
    url: "https://youtube.example/tube",
  },
});
const gone = () =>
  new AudioPlaybackError({ code: "MEDIA_ERR_NETWORK", message: "It failed" });

const openSingle = () => {
  const fake = openFake();
  const single = createSingleOnPlayer({ openPlayer: fake.open });
  return {
    ...fake,
    /** What the mix has of Single. */
    channel: () => fake.player.mix.channels.single,
    say: (state: Parameters<typeof fake.say>[1]) => fake.say("single", state),
    single,
  };
};
const session = () => getPlaybackSession("single");
const saved = () =>
  session()?.channels.find(({ id }) => id === session()?.activeChannelId);
const runtime = () => getPlaybackChannelRuntime("single-a");

beforeEach(async () => {
  onPlayer.single = undefined;
  flushPlaybackSessionWrites();
  resetAllPlaybackRuntime();
  await playbackSessionsCollection.stateWhenReady();
  await settingsCollection.stateWhenReady();
  for (const id of playbackSessionsCollection.state.keys()) {
    playbackSessionsCollection.delete(id);
  }
  for (const id of settingsCollection.state.keys()) {
    settingsCollection.delete(id);
  }
  settingsCollection.insert({
    audio: { cueOutputId: null, mainOutputId: "default" },
    id: "app-settings",
    player: { mode: "single", restoreStateOnLoad: true },
  });
  playbackSessionsCollection.insert({
    activeChannelId: "single-a",
    channels: [
      {
        ...createDefaultChannel("single-a", "single-primary", 0),
        radio: station("one"),
        volume: 0.4,
      },
      createDefaultChannel("single-b", "single-secondary", 1),
    ],
    crossfadePosition: 0.5,
    headphoneVolume: 1,
    id: "single",
    masterVolume: 0.75,
    tempo: 120,
  });
});
afterEach(() => {
  // Other tests share this page.
  onPlayer.single = undefined;
});

test("importing it is what puts Single on the player", () => {
  expect(getSinglePlayback).toThrow("isn't loaded yet");
  onPlayer.single = singleOfThePage;
  expect(getSinglePlayback()).toBe(singleOfThePage as never);
});

describe("what was saved", () => {
  test("opens as it was, plays nothing by itself, and asks for nothing that needs Web Audio", async () => {
    const { channel, played, player, single } = openSingle();
    await single.activate();
    expect(player.mix).toEqual({
      channels: {
        single: {
          muted: false,
          source: { id: expect.any(String), radio: station("one") },
          volume: 0.4,
        },
      },
      outputs: { main: { delayMs: 0, deviceId: undefined, volume: 0.75 } },
    });
    expect(played).not.toHaveBeenCalled();
    expect(runtime()).toMatchObject({ isLoading: false, isPlaying: false });
    expect(runtime().soundId).toBe(channel()?.source?.id ?? "");
  });

  test("a muted one opens muted", async () => {
    updatePlaybackSession("single", (draft) => {
      for (const each of draft.channels) {
        each.muted = true;
      }
    });
    const { channel, single } = openSingle();
    await single.activate();
    expect(channel()).toMatchObject({ muted: true, volume: 0.4 });
  });

  test("a platform's track from before stays there, and Play says why it doesn't play", async () => {
    updatePlaybackSession("single", (draft) => {
      for (const each of draft.channels) {
        each.radio = tube as never;
      }
    });
    const { played, single } = openSingle();
    await single.activate();
    await single.setPlaying(true);
    single.toggle();
    expect(played).not.toHaveBeenCalled();
    expect(runtime().error?.message).toBeTruthy();
    expect(saved()?.radio).toEqual(tube);
  });

  test("louder than recorded plays as recorded, and stays saved as it was", async () => {
    updatePlaybackSession("single", (draft) => {
      for (const each of draft.channels) {
        each.volume = 1.3;
      }
    });
    const { channel, single } = openSingle();
    await single.activate();
    expect(channel()?.volume).toBe(1);
    single.toggleMute();
    expect(saved()).toMatchObject({ muted: true, volume: 1.3 });
  });

  test("a change writes only itself, over what another tab saved", async () => {
    const { single } = openSingle();
    await single.activate();
    updatePlaybackSession("single", (draft) => {
      for (const each of draft.channels) {
        each.radio = station("other tab") as never;
      }
    });
    single.setVolume(0.6);
    expect(saved()).toMatchObject({
      radio: { id: "other tab" },
      volume: 0.6,
    });
  });

  test("the screen shows what this page has, whatever another tab saves or a reset takes away", async () => {
    const { say, single } = openSingle();
    await single.activate();
    say({ status: "playing" });
    updatePlaybackSession("single", (draft) => {
      for (const each of draft.channels) {
        Object.assign(each, { radio: station("other tab"), volume: 0.1 });
      }
    });
    expect(runtime()).toMatchObject({
      here: { muted: false, radio: { id: "one" }, volume: 0.4 },
      isPlaying: true,
    });
    playbackSessionsCollection.delete("single");
    await single.selectStation(station("two"));
    expect(runtime()).toMatchObject({
      here: { radio: { id: "two" }, volume: 0.4 },
      isLoading: true,
    });
  });

  test("a volume that is none opens at full level", async () => {
    const row = structuredClone(session());
    for (const each of row?.channels ?? []) {
      Object.assign(each, { volume: "loud" });
    }
    // Stored rows load as they are, but nothing lets a test write one.
    Object.defineProperty(playbackSessionsCollection, "state", {
      configurable: true,
      value: new Map([["single", row]]),
    });
    try {
      const { channel, single } = openSingle();
      await single.activate();
      expect(channel()).toMatchObject({
        source: { radio: { id: "one" } },
        volume: 1,
      });
    } finally {
      Reflect.deleteProperty(playbackSessionsCollection, "state");
    }
  });

  test("one that can't be written, as something in it is damaged, plays all the same", async () => {
    const { channel, played, single } = openSingle();
    await single.activate();
    const write = spyOn(
      playbackSessionsCollection,
      "update"
    ).mockImplementation(() => {
      throw new Error("Update validation failed");
    });
    try {
      await single.rebindStation(station("one", { description: "Newer" }));
      await single.selectStation(station("two"), { play: true });
      expect(write).toHaveBeenCalledTimes(2);
    } finally {
      write.mockRestore();
    }
    expect(channel()?.source?.radio.id).toBe("two");
    expect(played).toHaveBeenCalledTimes(1);
    expect(runtime().here?.radio?.id).toBe("two");
  });

  test("the first station of a new listener gets its channel", async () => {
    updatePlaybackSession("single", (draft) => {
      draft.activeChannelId = null;
      draft.channels = [];
    });
    const { single } = openSingle();
    await single.activate();
    await single.selectStation(station("two"));
    expect(session()?.activeChannelId).toBe("single-a");
    expect(saved()).toMatchObject({ radio: station("two"), volume: 1 });
  });

  test("the chosen speaker and delay count, also when somebody sets them while it plays", async () => {
    const { player, single } = openSingle();
    await single.activate();
    const setSound = (mainOutputId: string, mainDelayMs: number) =>
      settingsCollection.update("app-settings", (draft) => {
        draft.audio = {
          cueOutputId: null,
          delay: { cueDelayMs: 0, mainDelayMs },
          mainOutputId,
        };
      });
    setSound("kitchen", 40);
    const kitchen = { delayMs: 40, deviceId: "kitchen", volume: 0.75 };
    expect(player.mix.outputs).toEqual({ main: kitchen });
    const listeners = settingsCollection.subscriberCount;
    await single.deactivate();
    expect(settingsCollection.subscriberCount).toBe(listeners - 1);
    setSound("default", 0);
    expect(player.mix.outputs).toEqual({ main: kitchen });
  });
});

describe("choosing a station", () => {
  test("keeps playing or paused as it was, and a press on Play starts it", async () => {
    const { played, say, single } = openSingle();
    await single.activate();
    await single.selectStation(station("two"));
    expect(saved()?.radio).toEqual(station("two"));
    expect(played).not.toHaveBeenCalled();
    await single.selectStation(station("three"), { play: true });
    expect(played).toHaveBeenCalledTimes(1);
    say({ status: "playing" });
    await single.selectStation(station("four"), { play: true });
    // The player goes on by itself.
    expect(played).toHaveBeenCalledTimes(1);
    expect(runtime()).toMatchObject({ isLoading: true, isPlaying: true });
  });

  test("the one that is there already doesn't start anew", async () => {
    const { channel, played, say, single } = openSingle();
    await single.activate();
    const before = channel();
    await single.selectStation(station("one"), { play: true });
    expect(played).toHaveBeenCalledTimes(1);
    say({ status: "playing" });
    await single.selectStation(station("one"), { play: true });
    expect(played).toHaveBeenCalledTimes(1);
    expect(channel()).toBe(before);
  });

  test("before the mode is on is the press on the first screen, and plays in the same tap", () => {
    const { channel, played, single } = openSingle();
    void single.selectStation(station("two"), { play: true });
    expect(channel()?.source?.radio.id).toBe("two");
    expect(played).toHaveBeenCalledTimes(1);
  });

  test("after another mode came is too late", async () => {
    const { closed, played, single } = openSingle();
    await single.activate();
    await single.deactivate();
    expect(closed).toHaveBeenCalledTimes(1);
    await single.selectStation(station("two"), { play: true });
    await single.setPlaying(true);
    single.toggle();
    single.setVolume(0.1);
    expect(played).not.toHaveBeenCalled();
    expect(saved()).toMatchObject({ radio: { id: "one" }, volume: 0.4 });
    await single.activate();
    await single.setPlaying(true);
    expect(played).toHaveBeenCalledTimes(1);
  });

  test("one that can't play leaves the last one on, and says so once, away from it", async () => {
    const { channel, player, say, single } = openSingle();
    const onSwitchFailed = mock((_failure: object) => undefined);
    await single.activate();
    const first = channel()?.source;
    say({ status: "playing" });
    await single.selectStation(station("two"), { onSwitchFailed });
    // As the player does by itself.
    player.change((mix) => ({
      ...mix,
      channels: { single: { ...mix.channels.single, source: first } },
    }));
    const error = gone();
    const refused = { id: "it", radio: station("two") };
    say({ error, item: first, refused, status: "playing" });
    say({ error, item: first, refused, status: "playing" });
    expect(onSwitchFailed.mock.calls).toEqual([
      [
        {
          message: "Couldn't reach it. Press Play again.",
          station: station("two"),
        },
      ],
    ]);
    expect(saved()?.radio).toEqual(station("one"));
    expect(runtime()).toMatchObject({ error: null, isPlaying: true });
  });

  test("a line that breaks for a moment isn't one that can't play", async () => {
    const { say, single } = openSingle();
    const onSwitchFailed = mock((_failure: object) => undefined);
    await single.activate();
    await single.selectStation(station("two"), { onSwitchFailed });
    say({ status: "playing" });
    say({ error: gone(), status: "playing" });
    expect(onSwitchFailed).not.toHaveBeenCalled();
    expect(runtime()).toMatchObject({ error: null, isPlaying: true });
  });

  test("a platform's track is for the other modes, and what plays goes on", async () => {
    const { channel, played, single } = openSingle();
    await single.activate();
    await single.selectStation(tube, { play: true });
    expect(channel()?.source?.radio.id).toBe("one");
    expect(played).not.toHaveBeenCalled();
    expect(runtime().error?.message).toBeTruthy();
    await single.setPlaying(true);
    expect(runtime().error).toBeNull();
  });
});

test("a past show plays here, and goes where somebody wants it", async () => {
  const { player, played, single, sought } = openSingle();
  await single.activate();
  const episode = station("episode", {
    platformMetadata: {
      itemType: "episode",
      platform: "radio-shows",
      url: "https://radioblackout.org/podcast/rol/",
    },
  });
  await single.selectStation(episode, { play: true });
  expect(played).toHaveBeenCalledWith("single");
  expect(player.mix.channels.single?.source?.radio).toEqual(episode);
  single.seek(1800);
  expect(sought).toHaveBeenCalledWith("single", 1800);
});

describe("the station's record", () => {
  test("a new one plays on, at the address that it has now", async () => {
    const { channel, resolve, single } = openSingle();
    await single.activate();
    const before = channel()?.source;
    // Saved under another id.
    const copy = station("copy", { streamUrl: station("one").streamUrl });
    await single.rebindStation(copy);
    expect(channel()?.source).toMatchObject({ id: before?.id, radio: copy });
    const edited = { ...copy, streamUrl: "https://radio.example/new.mp3" };
    await single.rebindStation(edited);
    expect(channel()?.source?.id).toBe(before?.id ?? "");
    expect(await resolve("single")).toMatchObject({
      success: { live: true, url: edited.streamUrl },
    });
    expect(saved()?.radio).toEqual(edited);
    const now = channel();
    await single.rebindStation({ ...edited });
    await single.rebindStation(station("another"));
    expect(channel()).toBe(now);
  });

  test("leaves alone what another tab chose since", async () => {
    const { channel, single } = openSingle();
    await single.activate();
    const chooseElsewhere = (id: string) =>
      updatePlaybackSession("single", (draft) => {
        for (const each of draft.channels) {
          each.radio = station(id) as never;
        }
      });
    chooseElsewhere("other tab");
    const edited = station("one", { description: "Newer" });
    await single.rebindStation(edited);
    expect(channel()?.source?.radio).toEqual(edited);
    expect(saved()?.radio?.id).toBe("other tab");
    await single.releaseStation(station("one"));
    expect(channel()?.source).toBeUndefined();
    expect(saved()?.radio?.id).toBe("other tab");
    // What is chosen here counts again.
    await single.selectStation(station("two"));
    expect(saved()?.radio?.id).toBe("two");
  });

  test("counts from when the screen first shows, before the mode is on", async () => {
    const { channel, nowPlaying, single } = openSingle();
    const edited = station("one", { streamUrl: "https://radio.example/new" });
    await single.rebindStation(edited);
    single.show({ title: "A song" });
    await single.activate();
    expect(channel()?.source?.radio).toEqual(edited);
    expect(saved()?.radio).toEqual(edited);
    expect(nowPlaying()).toEqual({ title: "A song" });

    const other = openSingle();
    await other.single.releaseStation(edited);
    await other.single.activate();
    expect(other.channel()?.source).toBeUndefined();
    expect(saved()?.radio).toBeNull();
  });

  test("a song doesn't start the player, and is told again once there is a sound", async () => {
    const { nowPlaying, open } = openFake();
    const openPlayer = mock(open);
    const single = createSingleOnPlayer({ openPlayer });
    single.show({ title: "A song" });
    expect(openPlayer).not.toHaveBeenCalled();
    await single.activate();
    expect(openPlayer).toHaveBeenCalledTimes(1);
    single.show({ title: "A song" });
    expect(nowPlaying()).toEqual({ title: "A song" });
  });

  test("a deleted one stops and goes, and only that one", async () => {
    const { channel, single } = openSingle();
    await single.activate();
    await single.releaseStation(station("two"));
    expect(channel()?.source?.radio.id).toBe("one");
    await single.releaseStation(station("one"));
    expect(channel()?.source).toBeUndefined();
    expect(saved()?.radio).toBeNull();
    expect(runtime().soundId).toBeNull();
  });
});

describe("what the screen shows", () => {
  test("loading, playing, a dropout and what comes after a pause", async () => {
    const { say, single } = openSingle();
    await single.activate();
    const seen = (
      status: "loading" | "paused" | "playing",
      buffering = false
    ) => {
      say({ buffering, paused: status === "paused", status });
      const { isBuffering, isLoading, isPlaying } = runtime();
      return { isBuffering, isLoading, isPlaying };
    };
    const off = { isBuffering: false, isLoading: false, isPlaying: false };
    expect(seen("loading")).toEqual({
      ...off,
      isLoading: true,
      isPlaying: true,
    });
    expect(seen("playing")).toEqual({ ...off, isPlaying: true });
    expect(seen("loading", true)).toEqual({
      ...off,
      isBuffering: true,
      isPlaying: true,
    });
    expect(seen("paused")).toEqual(off);
    expect(seen("loading")).toEqual({
      ...off,
      isLoading: true,
      isPlaying: true,
    });
  });

  test("why it doesn't play, until somebody tries again", async () => {
    const { say, single } = openSingle();
    await single.activate();
    say({ error: gone(), paused: true, status: "failed" });
    expect(runtime()).toMatchObject({
      error: { message: "Couldn't reach it. Press Play again." },
      isPlaying: false,
    });
    await single.setPlaying(true);
    expect(runtime().error).toBeNull();
  });

  test("a browser that wants a tap reads as before, and is over with the tap", async () => {
    const { say, single } = openSingle();
    await single.activate();
    say({ status: "blocked" });
    expect(runtime()).toMatchObject({
      error: {
        message: "Press Play again.",
      },
      isLoading: false,
      isPlaying: false,
    });
    say({ status: "playing" });
    expect(runtime()).toMatchObject({ error: null, isPlaying: true });
  });

  test("the lock screen has the station, and its song once that is known", async () => {
    const { nowPlaying, single } = openSingle();
    await single.activate();
    expect(nowPlaying()).toEqual({
      artist: "Station one",
      title: "Station one",
    });
    const artwork = [{ src: "https://radio.example/song.jpg" }];
    single.show({ album: "Área", artist: "Café", artwork, title: "“Ça va”" });
    expect(nowPlaying()).toEqual({
      album: "Area",
      artist: "Cafe",
      artwork,
      title: '"Ca va"',
    });
    expect(saved()?.radio).toEqual(station("one"));
    await single.selectStation(
      station("two", { logoUrl: "https://radio.example/two.png" })
    );
    expect(nowPlaying()).toMatchObject({
      artwork: [{ src: "https://radio.example/two.png" }],
      title: "Station two",
    });
  });
});

describe("volume", () => {
  test("mute keeps it, and Unmute after the slider was at 0 goes back to what was heard", async () => {
    const { channel, single } = openSingle();
    await single.activate();
    single.toggleMute();
    expect(channel()).toMatchObject({ muted: true, volume: 0.4 });
    single.setVolume(0.3);
    expect(channel()).toMatchObject({ muted: false, volume: 0.3 });
    single.setVolume(0);
    expect(saved()).toMatchObject({ muted: false, volume: 0 });
    single.toggleMute();
    expect(saved()).toMatchObject({ muted: false, volume: 0.3 });
  });

  test("what the player itself changes is saved, too", async () => {
    const { player, single } = openSingle();
    await single.activate();
    player.change((mix) => set(mix, "single:volume", 0.9));
    expect(saved()?.volume).toBe(0.9);
  });
});

test("the play button leaves it to the player, which knows of the tap before it", async () => {
  const { paused, played, say, single } = openSingle();
  await single.activate();
  single.toggle();
  expect(played).toHaveBeenCalledTimes(1);
  say({ status: "playing" });
  single.toggle();
  await single.setPlaying(false);
  expect(paused).toHaveBeenCalledTimes(2);
});
