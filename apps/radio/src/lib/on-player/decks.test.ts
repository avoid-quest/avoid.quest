import {
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";

import {
  AudioCaptureError,
  AudioPlaybackError,
  AudioRoutingError,
} from "@avoid.quest/media";
import { edit } from "@avoid.quest/media/player";
import { current, emptyQueue } from "@avoid.quest/media/queue";
import { Effect } from "effect";

import { createDefaultEffectConfig } from "@/lib/audio";
import type { Radio } from "@/lib/audio";
import type { FileAudioMetadata } from "@/lib/audio/file-metadata";
import { flushPlaybackSessionWrites } from "@/lib/collections/node-session-persistence";
import {
  createDefaultChannel,
  getPlaybackSession,
  playbackSessionsCollection,
  updatePlaybackChannel,
  updatePlaybackSession,
} from "@/lib/collections/playback-sessions";
import { PLATFORM_ITEMS } from "@/lib/dj-library-sources";
import { getDeckA, getMixer } from "@/lib/hooks/use-dj-state";
import { PlatformUnreachableError } from "@/lib/platform-stream-refresh";
import { djDesk } from "@/lib/stores/dj-desk-store";
import { getDjError, setDjError } from "@/lib/stores/dj-runtime-store";
import { getPlaybackChannelRuntime } from "@/lib/stores/playback-runtime-store";

import { createDecksOnPlayer } from "./decks";
import type { DecksOnPlayerOptions } from "./decks";
import { DESK_KEY, forgetDesk } from "./desk-key";
import { CHROME, openFake, pretendBrowser } from "./fake-player";

const SPEAKERS = {
  cueDelayMs: 0,
  cueOutputId: null as string | null,
  mainDelayMs: 0,
  mainOutputId: "default",
};

const station = (id: string): Radio => ({
  id,
  name: `Station ${id}`,
  streamUrl: `https://radio.example/${id}.mp3`,
});
const playlist = (): Radio => ({
  id: "list",
  name: "List",
  platformMetadata: {
    itemType: "playlist",
    platform: "youtube",
    tracks: ["one", "two", "three"].map((videoId) => ({
      name: videoId,
      streamUrl: "",
      videoId,
    })),
    url: "https://youtube.example/list",
  },
  streamUrl: "yt:one",
});
const fileNamed = (name: string): FileAudioMetadata => ({
  displayName: name,
  duration: 60,
  fileName: `${name}.mp3`,
  fileSize: 1,
  mimeType: "audio/mpeg",
  objectUrl: `blob:${name}`,
});

function openDecks(
  options: Partial<DecksOnPlayerOptions> = {},
  speakers = SPEAKERS
) {
  const fake = openFake();
  const session = getPlaybackSession("dj");
  if (!session) {
    throw new Error("Expected a DJ session");
  }
  const all = createDecksOnPlayer({ openPlayer: fake.open, ...options });
  all.open(session, speakers);
  return { ...fake, ...all, a: all.decks.deck("deck-a") };
}

type LoadedItem = Awaited<
  ReturnType<NonNullable<DecksOnPlayerOptions["loadItem"]>>
>;
/** What Radio's own record has once the finger is off the knob. */
const savedSession = () => {
  flushPlaybackSessionWrites();
  return getPlaybackSession("dj");
};
const saved = (deckId = "deck-a") =>
  savedSession()?.channels.find(({ id }) => id === deckId);
const runtime = (deckId = "deck-a") => getPlaybackChannelRuntime(deckId);
const gone = (message = "It failed") =>
  new AudioPlaybackError({ code: "MEDIA_ERR_NETWORK", message });

/** What a browser, or one of its tabs, keeps from one page to the next, for one test. */
function withStorage(
  setItem?: (key: string, value: string) => void,
  area: "localStorage" | "sessionStorage" = "localStorage"
): Disposable {
  const before = Object.getOwnPropertyDescriptor(globalThis, area);
  const kept = new Map<string, string>();
  Object.defineProperty(globalThis, area, {
    configurable: true,
    value: {
      getItem: (key: string) => kept.get(key) ?? null,
      removeItem: (key: string) => kept.delete(key),
      setItem:
        setItem ?? ((key: string, value: string) => kept.set(key, value)),
    },
  });
  return {
    [Symbol.dispose]: () => {
      if (before) {
        Object.defineProperty(globalThis, area, before);
      } else {
        Reflect.deleteProperty(globalThis, area);
      }
    },
  };
}

let leaveBrowser = (): void => undefined;
afterEach(() => {
  leaveBrowser();
  // Other tests share this page, and no deck of theirs plays.
  djDesk.setState(() => undefined);
});
beforeEach(async () => {
  leaveBrowser = pretendBrowser(CHROME);
  flushPlaybackSessionWrites();
  forgetDesk();
  await playbackSessionsCollection.stateWhenReady();
  for (const id of playbackSessionsCollection.state.keys()) {
    playbackSessionsCollection.delete(id);
  }
  playbackSessionsCollection.insert({
    activeChannelId: null,
    channels: [
      createDefaultChannel("deck-a", "deck-a", 0),
      createDefaultChannel("deck-b", "deck-b", 1),
    ],
    crossfadePosition: 0.5,
    headphoneVolume: 1,
    id: "dj",
    masterVolume: 1,
    tempo: 120,
  });
});

describe("what a deck plays", () => {
  test("is saved as Radio saves it, and opened ahead when nothing plays", async () => {
    const { a, paused } = openDecks();
    expect(await a.load({ radio: station("one"), type: "library" })).toEqual({
      type: "loaded",
    });
    expect(saved()?.radio).toEqual(station("one"));
    expect(paused).toHaveBeenCalledWith("deck-a");
    expect(runtime()).toMatchObject({ isLoading: false, isPlaying: false });
  });

  test("goes on until the next station plays, and stays when that one can't", async () => {
    const { a, paused, player, say } = openDecks();
    await a.load({ radio: station("one"), type: "library" });
    say("deck-a", { status: "playing" });
    paused.mockClear();
    const { item } = player.state.channels["deck-a"] ?? {};
    await a.load({ radio: station("two"), type: "library" });
    expect(paused).not.toHaveBeenCalled();
    expect(runtime()).toMatchObject({ isLoading: true, isPlaying: true });
    expect(saved()?.radio?.id).toBe("two");
    // As the player does by itself.
    player.change((mix) =>
      edit(mix, "deck-a", ({ queue }) => ({
        queue: queue && item && { ...queue, entries: [item] },
      }))
    );
    const later = spyOn(globalThis, "setTimeout");
    const refused = { id: "it", radio: station("two") };
    say("deck-a", { error: gone(), item, refused, status: "playing" });
    expect(saved()?.radio?.id).toBe("one");
    expect(getDjError("deck-a")).toBe("Couldn't reach it. Try another one.");
    expect(runtime()).toMatchObject({ isLoading: false, isPlaying: true });
    // It goes by itself, as what plays is all right.
    const [goAway] = later.mock.calls.find(([, ms]) => ms === 6000) ?? [];
    if (typeof goAway === "function") {
      goAway();
    }
    later.mockRestore();
    expect(getDjError("deck-a")).toBeNull();
  });

  test("a song that is to wait takes the place of what plays, and doesn't start", async () => {
    const { a, paused, played, say } = openDecks();
    await a.load({ radio: station("one"), type: "library" });
    say("deck-a", { status: "playing" });
    paused.mockClear();
    await a.load({ autoPlay: false, radio: station("two"), type: "track" });
    expect(paused).toHaveBeenCalledTimes(1);
    expect(played).not.toHaveBeenCalled();
    await a.load({ autoPlay: true, radio: station("three"), type: "track" });
    expect(played).toHaveBeenCalledTimes(1);
    say("deck-a", { status: "playing" });
    paused.mockClear();
    await a.load({ autoPlay: true, radio: station("four"), type: "track" });
    expect(paused).not.toHaveBeenCalled();
  });

  test("the same station again starts anew", async () => {
    const { a, player } = openDecks();
    const load = () => a.load({ radio: station("one"), type: "library" });
    await load();
    const { item } = player.state.channels["deck-a"] ?? {};
    await load();
    expect(player.state.channels["deck-a"]?.item?.id).not.toBe(item?.id);
  });

  test("Eject keeps how the deck is set, without repeat", async () => {
    const { a } = openDecks();
    await a.load({ radio: station("one"), type: "library" });
    a.change({ pan: 0.5, type: "pan" });
    a.change({ enabled: true, type: "repeat" });
    a.change({ enabled: false, type: "autoplay" });
    await a.load({ autoPlay: false, radio: null, type: "track" });
    expect(saved()).toMatchObject({
      autoplay: true,
      pan: 0.5,
      radio: null,
      repeat: false,
    });
    expect(runtime()).toMatchObject({ isPlaying: false, soundId: null });
  });

  test("a source with a form of its own only opens that", async () => {
    const { a, decks } = openDecks();
    await a.load({ radio: station("one"), type: "library" });
    setDjError("Still there", "deck-a");
    const [form] = PLATFORM_ITEMS;
    expect(form && (await a.load({ radio: form, type: "library" }))).toEqual({
      platform: "external",
      type: "pending-platform",
    });
    expect(decks.pendingSource.getSnapshot()["deck-a"]).toBe("external");
    expect(saved()?.radio?.id).toBe("one");
    expect(getDjError("deck-a")).toBe("Still there");
    decks.pendingSource.cancel("deck-a");
    expect(decks.pendingSource.getSnapshot()["deck-a"]).toBeNull();
    await a.load({ radio: form ?? null, type: "library" });
    await a.load({ radio: station("two"), type: "library" });
    expect(decks.pendingSource.getSnapshot()["deck-a"]).toBeNull();
  });

  test("an address that takes a while lands only if nobody asked for anything else", async () => {
    const answers: ((answer: LoadedItem) => void)[] = [];
    const signals: (AbortSignal | undefined)[] = [];
    const { a, decks } = openDecks({
      loadItem: (_url, options) => {
        signals.push(options?.signal);
        return new Promise((resolve) => {
          answers.push(resolve);
        });
      },
    });
    const url = "https://radio.example/file.mp3";
    const first = a.load({ type: "static-audio-url", url });
    // Opening another form is asking for something else.
    const [form] = PLATFORM_ITEMS;
    await a.load({ radio: form ?? null, type: "library" });
    expect(signals[0]?.aborted).toBe(true);
    answers[0]?.({ radio: station("late"), success: true });
    expect(await first).toEqual({ type: "loaded" });
    expect(saved()?.radio).toBeNull();
    expect(decks.pendingSource.getSnapshot()["deck-a"]).toBe("external");

    const second = a.load({ type: "static-audio-url", url });
    await a.load({ radio: station("one"), type: "library" });
    answers[1]?.({ code: "GONE", error: "It is gone", success: false });
    expect(await second).toEqual({ type: "loaded" });

    const third = a.load({ type: "static-audio-url", url });
    answers[2]?.({ code: "GONE", error: "It is gone", success: false });
    expect(await third).toEqual({ message: "It is gone", type: "failed" });
    expect(saved()?.radio?.id).toBe("one");
  });

  test("an address that isn't one of the web is refused, behind a link and in a list", async () => {
    const radio = { ...station("bad"), streamUrl: "file:///music.mp3" };
    const { a, resolve } = openDecks({
      loadItem: () => Promise.resolve({ radio, success: true }),
    });
    const message = "That address can't be played.";
    await a.load({ radio: station("one"), type: "library" });
    expect(
      await a.load({ type: "static-audio-url", url: "https://a.example/a.m3u" })
    ).toEqual({ message, type: "failed" });
    expect(saved()?.radio?.id).toBe("one");
    await a.load({ autoPlay: true, radio, type: "track" });
    expect(await resolve("deck-a")).toMatchObject({
      failure: { message, recoverable: false },
    });
  });
});

describe("an album", () => {
  test("goes on by itself, and what plays is what is saved", async () => {
    const { a, player, resolve, say } = openDecks({
      resolveStream: (input) =>
        Promise.resolve({
          streamFormat: "progressive",
          streamUrl: `https://video.example/${"videoId" in input ? input.videoId : ""}`,
        }),
    });
    await a.load({ autoPlay: true, radio: playlist(), type: "track" });
    expect(await resolve("deck-a")).toMatchObject({
      success: { url: "https://video.example/one" },
    });
    say("deck-a", { status: "playing" });
    expect(saved()?.radio).toMatchObject({
      platformMetadata: { currentTrackIndex: 0 },
      streamUrl: "https://video.example/one",
    });
    player.turn("deck-a:next");
    expect(saved()?.radio?.platformMetadata).toMatchObject({
      currentTrackIndex: 1,
    });
    expect(player.mix.channels["deck-a"]?.playOn).toBe(true);
  });

  test("a track that somebody picks from its list doesn't start the list anew", async () => {
    const { a, decks, player } = openDecks();
    await a.load({ autoPlay: true, radio: playlist(), type: "track" });
    const before = player.mix.channels["deck-a"]?.queue?.entries;
    const now = saved()?.radio;
    if (!now?.platformMetadata) {
      throw new Error("Expected the list");
    }
    await a.load({
      autoPlay: true,
      radio: {
        ...(now as Radio),
        platformMetadata: {
          ...now.platformMetadata,
          currentTrackIndex: 2,
        } as Radio["platformMetadata"],
      },
      streamUrl: "yt:three",
      type: "track-url",
    });
    const { queue } = player.mix.channels["deck-a"] ?? {};
    expect(queue?.entries).toBe(before);
    expect(queue?.currentIndex).toBe(2);
    expect(decks.pendingTrack.getSnapshot()["deck-a"]).toBeNull();
  });

  test("a track of a list that the deck doesn't have starts there", async () => {
    const { a, player } = openDecks();
    await a.load({
      autoPlay: true,
      radio: playlist(),
      streamUrl: "yt:two",
      type: "track-url",
    });
    const { queue } = player.mix.channels["deck-a"] ?? {};
    expect(queue && current(queue)?.radio.streamUrl).toBe("yt:two");
    expect(queue?.entries).toHaveLength(3);
  });

  test("asks its platform again once an address has run out", async () => {
    let asked = 0;
    const { a, resolve, say } = openDecks({
      resolveStream: () => {
        asked += 1;
        return Promise.resolve({
          streamFormat: "progressive",
          streamUrl: `https://video.example/${asked}`,
        });
      },
    });
    await a.load({ autoPlay: true, radio: playlist(), type: "track" });
    await resolve("deck-a");
    // The address is known by now.
    expect(await resolve("deck-a")).toMatchObject({
      success: { url: "https://video.example/1" },
    });
    expect(await resolve("deck-a", true)).toMatchObject({
      success: { url: "https://video.example/2" },
    });
    say("deck-a", { status: "playing" });
    expect(saved()?.radio?.streamUrl).toBe("https://video.example/2");
  });

  test("a platform that says no is quoted, also while something else plays on, and only then", async () => {
    let answer: string | null = null;
    const { a, player, resolve, say } = openDecks({
      resolveStream: () =>
        Promise.resolve(
          answer === null
            ? null
            : { streamFormat: "progressive", streamUrl: answer }
        ),
    });
    await a.load({ radio: station("one"), type: "library" });
    say("deck-a", { status: "playing" });
    const { item } = player.state.channels["deck-a"] ?? {};
    await a.load({ autoPlay: true, radio: playlist(), type: "track" });
    await resolve("deck-a");
    const { next } = player.state.channels["deck-a"] ?? {};
    say("deck-a", { error: gone(), item, refused: next, status: "playing" });
    expect(getDjError("deck-a")).toBe("YouTube doesn't give it out right now.");
    // It does after all, and then the line fails.
    answer = "https://video.example/one";
    await resolve("deck-a");
    say("deck-a", { error: gone(), paused: true, status: "failed" });
    expect(getDjError("deck-a")).toBe("Couldn't reach it. Press Play again.");
  });

  test("says that a platform doesn't give a track out, and doesn't ask for ever", async () => {
    const { a, resolve, say } = openDecks({
      resolveStream: () => Promise.resolve(null),
    });
    await a.load({ autoPlay: true, radio: playlist(), type: "track" });
    const answer = await resolve("deck-a");
    expect(answer).toMatchObject({ failure: { recoverable: false } });
    say("deck-a", { error: gone(), paused: true, status: "failed" });
    expect(getDjError("deck-a")).toBe("YouTube doesn't give it out right now.");
  });

  test("a platform that couldn't be asked may still have the song, so the list doesn't go on without it", async () => {
    const { a, resolve } = openDecks({
      resolveStream: () =>
        Promise.reject(
          new PlatformUnreachableError({ cause: new TypeError("Load failed") })
        ),
    });
    await a.load({ autoPlay: true, radio: playlist(), type: "track" });
    expect(await resolve("deck-a")).toMatchObject({
      failure: { recoverable: true },
    });
  });
});

describe("how a deck is set", () => {
  test("saves the speed that the player went back to by itself", () => {
    const { a, player } = openDecks();
    a.change({ speed: 1.32, type: "speed" });
    expect(saved()?.speed).toBe(1.32);
    player.change((mix) => edit(mix, "deck-a", { speed: 1 }));
    expect(saved()?.speed).toBe(1);
  });

  test("goes to the player and into what is saved", () => {
    const { a, player } = openDecks();
    a.change({ type: "volume", volume: 0.7 });
    a.change({ pan: -0.5, type: "pan" });
    a.change({ speed: 9, type: "speed" });
    a.change({ type: "channel-filter", value: 0.3 });
    a.change({ muted: true, type: "mute" });
    a.change({ type: "effects-dry-wet", value: 0.2 });
    expect(player.mix.channels["deck-a"]).toMatchObject({
      filter: 0.3,
      muted: true,
      pan: -0.5,
      speed: 2,
      volume: 0.7,
      wet: 0.2,
    });
    expect(saved()).toMatchObject({
      channelFilter: 0.3,
      effectsDryWet: 0.2,
      muted: true,
      pan: -0.5,
      speed: 2,
      volume: 0.7,
    });
    expect(saved("deck-b")).toEqual(
      createDefaultChannel("deck-b", "deck-b", 1)
    );
  });

  test("the mixer is saved too", () => {
    const { player } = openDecks();
    player.set("crossfader", 0.1);
    player.set("main:volume", 0.4);
    player.set("cue:volume", 0.3);
    player.set("tempo", 90);
    expect(savedSession()).toMatchObject({
      crossfadePosition: 0.1,
      headphoneVolume: 0.3,
      masterVolume: 0.4,
      tempo: 90,
    });
  });

  test("a finger on the crossfader is seen at every step, and saved once in a while", () => {
    const { close, player } = openDecks();
    const saves = spyOn(playbackSessionsCollection, "update");
    try {
      for (let step = 1; step <= 40; step += 1) {
        player.set("crossfader", step / 100);
        expect(getMixer()?.crossfadePosition).toBe(step / 100);
      }
      expect(saves.mock.calls.length).toBeLessThan(3);
      // Leaving DJ mode doesn't wait for the next time.
      close();
      expect(getPlaybackSession("dj")?.crossfadePosition).toBe(0.4);
    } finally {
      saves.mockRestore();
    }
  });

  test("leaves alone what another tab has saved meanwhile", () => {
    const { a } = openDecks();
    updatePlaybackChannel("dj", "deck-a", (draft) => {
      draft.pan = 0.9;
    });
    a.change({ type: "volume", volume: 0.5 });
    expect(saved()).toMatchObject({ pan: 0.9, volume: 0.5 });
  });

  test("the screens show what this tab plays, whatever another one has saved since", () => {
    const { a, close } = openDecks();
    updatePlaybackSession("dj", (draft) => {
      draft.crossfadePosition = 1;
    });
    updatePlaybackChannel("dj", "deck-a", (draft) => {
      draft.pan = -1;
      draft.volume = 0;
    });
    expect(getDeckA()).toMatchObject({ pan: 0, volume: 1 });
    a.change({ type: "volume", volume: 0.8 });
    expect(getDeckA()).toMatchObject({ pan: 0, volume: 0.8 });
    expect(getMixer()?.crossfadePosition).toBe(0.5);
    // Nothing new to save, but it is to show.
    a.change({ type: "volume", volume: 0 });
    expect(getDeckA()?.volume).toBe(0);
    close();
    expect(getDeckA()?.pan).toBe(-1);
    expect(getMixer()?.crossfadePosition).toBe(1);
  });

  test("DJ mode that comes back saves nothing until something is new", () => {
    const { close, open, player } = openDecks();
    player.set("crossfader", 0.1);
    close();
    // Another tab.
    updatePlaybackSession("dj", (draft) => {
      draft.crossfadePosition = 1;
    });
    const session = getPlaybackSession("dj");
    if (!session) {
      throw new Error("Expected a DJ session");
    }
    const saves = spyOn(playbackSessionsCollection, "update");
    try {
      open(session, SPEAKERS);
      flushPlaybackSessionWrites();
      expect(saves).not.toHaveBeenCalled();
    } finally {
      saves.mockRestore();
    }
  });

  test("the place in a song isn't saved with another tab's song", async () => {
    const { a, player, say } = openDecks();
    const goTo = (startAt: number) =>
      player.change((mix) => edit(mix, "deck-a", { startAt }));
    await a.load({ radio: station("one"), type: "library" });
    say("deck-a", { status: "playing" });
    goTo(12);
    expect(saved()?.position).toBe(12);
    await a.load({ radio: station("two"), type: "library" });
    expect(saved()).toMatchObject({
      position: undefined,
      radio: { id: "two" },
    });
    updatePlaybackChannel("dj", "deck-a", (draft) => {
      Object.assign(draft, { position: 7, radio: station("theirs") });
    });
    goTo(61);
    expect(saved()).toMatchObject({ position: 7, radio: { id: "theirs" } });
  });

  test("leaves alone the effects and the filter that another tab has saved meanwhile", () => {
    const { a, say } = openDecks();
    const theirs = createDefaultEffectConfig("compressor", "theirs", 0);
    updatePlaybackChannel("dj", "deck-a", (draft) => {
      draft.effects = [theirs];
      draft.filter = { ...draft.filter, enabled: true };
    });
    say("deck-a", { status: "playing" });
    a.change({ pan: 0.5, type: "pan" });
    expect(saved()).toMatchObject({
      effects: [{ id: "theirs" }],
      filter: { enabled: true },
      pan: 0.5,
    });
  });

  test("a fader above 100 % opens where it was saved, and stays there", () => {
    updatePlaybackChannel("dj", "deck-a", (draft) => {
      draft.volume = 1.4;
    });
    const { close, player } = openDecks();
    expect(player.mix.channels["deck-a"]?.volume).toBe(1.4);
    close();
    expect(openDecks().player.mix.channels["deck-a"]?.volume).toBe(1.4);
    expect(saved()?.volume).toBe(1.4);
  });

  test("effects come, change, move and go, and the exact filter stays first", () => {
    const { a, player } = openDecks();
    a.change({
      filter: {
        enabled: true,
        frequency: 500,
        gain: 0,
        Q: 1,
        type: "highpass",
      },
      type: "filter",
    });
    for (const id of ["one", "two"]) {
      const effect = createDefaultEffectConfig("delay", id, 0);
      a.change({ change: { effect, type: "add" }, type: "effect" });
    }
    a.change({
      change: { effectId: "one", patch: { enabled: true }, type: "update" },
      type: "effect",
    });
    a.change({
      change: { effectIds: ["two", "one"], type: "reorder" },
      type: "effect",
    });
    const ids = () =>
      player.mix.channels["deck-a"]?.effects?.map(({ id }) => id);
    expect(ids()).toEqual(["strip-filter", "two", "one"]);
    expect(saved()?.effects.map(({ enabled, id }) => [id, enabled])).toEqual([
      ["two", false],
      ["one", true],
    ]);
    expect(saved()?.filter).toMatchObject({ enabled: true, frequency: 500 });
    a.change({ change: { effectId: "two", type: "remove" }, type: "effect" });
    expect(ids()).toEqual(["strip-filter", "one"]);
  });

  test("Reset puts everything back and starts the track again", async () => {
    const { a, sought } = openDecks();
    await a.load({ radio: station("one"), type: "library" });
    const { pan, speed, muted, volume, channelFilter, effectsDryWet } =
      createDefaultChannel("deck-a", "deck-a", 0);
    a.change({ type: "volume", volume: 0.2 });
    a.change({ pan: 0.5, type: "pan" });
    a.change({ speed: 1.5, type: "speed" });
    a.change({ muted: true, type: "mute" });
    a.change({ type: "channel-filter", value: -0.5 });
    a.change({ type: "effects-dry-wet", value: 0.5 });
    a.change({
      change: {
        effect: createDefaultEffectConfig("delay", "one", 0),
        type: "add",
      },
      type: "effect",
    });
    await a.transport({ type: "reset" });
    expect(saved()).toMatchObject({
      channelFilter,
      effects: [],
      effectsDryWet,
      muted,
      pan,
      speed,
      volume,
    });
    expect(saved()?.radio?.id).toBe("one");
    expect(sought).toHaveBeenCalledWith("deck-a", 0);
  });

  test("a key for the cue does nothing without headphones", () => {
    const without = openDecks();
    without.a.change({ type: "cue" });
    expect(saved()?.cueEnabled).toBe(false);
    without.close();
    const { a } = openDecks({}, { ...SPEAKERS, cueOutputId: "phones" });
    a.change({ type: "cue" });
    expect(saved()?.cueEnabled).toBe(true);
    a.change({ type: "cue" });
    expect(saved()?.cueEnabled).toBe(false);
  });
});

describe("a microphone or a shared tab", () => {
  const input = { deviceId: "desk", deviceLabel: "Desk", type: "device-input" };
  const mic = { ...input, type: "device-input" } as const;
  const tab = { ...mic, capture: "display", sourceUrl: "" } as const;
  const off = new AudioPlaybackError({ code: "AbortError", message: "Off" });

  test("plays at once, with the channels that were picked", async () => {
    const { a, played, resolve } = openDecks();
    await a.load(mic);
    expect(played).toHaveBeenCalledWith("deck-a");
    a.change({
      selection: { left: 1, right: 1 },
      type: "device-channel-selection",
    });
    expect(await resolve("deck-a")).toMatchObject({
      success: { channels: { left: 1, right: 1 }, input: "desk" },
    });
    expect(saved()?.radio?.platformMetadata).toMatchObject({
      channelSelection: { left: 1, right: 1 },
    });
    await a.load(tab);
    expect(await resolve("deck-a")).toMatchObject({
      success: { input: "tab" },
    });
  });

  test("offers all inputs that a sound card has", async () => {
    const { a, say, whenPlayed } = openDecks();
    whenPlayed((id) =>
      Effect.sync(() => say(id, { inputChannels: 4, status: "playing" }))
    );
    await a.load(mic);
    expect(saved()?.radio?.platformMetadata).toMatchObject({ channelCount: 4 });
  });

  test("what the deck had comes back when the picker is closed, and its form says nothing", async () => {
    const { a, decks, player, whenPlayed } = openDecks();
    await a.load({ radio: station("one"), type: "library" });
    const track = player.state.channels["deck-a"]?.item;
    // As the player answers it.
    whenPlayed(() => Effect.fail(off));
    const sharing = a.load(tab);
    await expect(sharing).rejects.toMatchObject({ cancelled: true });
    expect(player.state.channels["deck-a"]?.item).toBe(track);
    expect(player.mix.channels["deck-a"]?.startAt).toBe(12);
    expect(saved()?.radio?.id).toBe("one");
    expect(getDjError("deck-a")).toBeNull();
    expect(decks.pendingSource.getSnapshot()["deck-a"]).toBeNull();
  });

  test("a microphone that is paused before it opens stays, without a word", async () => {
    const { a, whenPlayed } = openDecks();
    whenPlayed(() => Effect.fail(off));
    await a.load(mic);
    expect(saved()?.radio?.name).toBe("Desk");
    expect(getDjError("deck-a")).toBeNull();
  });

  test("a tab without sound says so in its form, and the deck stays as it was", async () => {
    const { a, whenPlayed } = openDecks();
    whenPlayed(() =>
      Effect.fail(
        new AudioCaptureError({ code: "NO_AUDIO_TRACK", message: "" })
      )
    );
    await expect(a.load(tab)).rejects.toMatchObject({
      cancelled: false,
      message: expect.stringContaining("enable Share tab audio"),
    });
    expect(saved()?.radio).toBeNull();
  });

  test("a microphone that is refused late leaves alone what came after it", async () => {
    const { a, whenPlayed } = openDecks();
    await a.load({ radio: station("one"), type: "library" });
    const asked = Promise.withResolvers<undefined>();
    const refused = new AudioCaptureError({
      code: "PERMISSION_DENIED",
      message: "No",
    });
    whenPlayed(() =>
      Effect.promise(() => asked.promise).pipe(
        Effect.andThen(Effect.fail(refused))
      )
    );
    const microphone = a.load(mic);
    await a.load({ radio: station("two"), type: "library" });
    asked.resolve(undefined);
    await microphone;
    expect(saved()?.radio?.id).toBe("two");
    expect(getDjError("deck-a")).toBeNull();
  });

  test("a microphone that is refused says so on its deck", async () => {
    const { a, whenPlayed } = openDecks();
    whenPlayed(() =>
      Effect.fail(
        new AudioCaptureError({
          code: "PERMISSION_DENIED",
          message: "Audio capture failed: NotAllowedError",
        })
      )
    );
    await a.load(mic);
    expect(getDjError("deck-a")).toBe(
      "Microphone blocked. Allow it in your browser settings."
    );
    expect(saved()?.radio).toBeNull();
  });
});

test("the lock screen has the tracks by their names, and the first one's pictures", async () => {
  const { a, decks, nowPlaying } = openDecks();
  const list = playlist();
  await a.load({
    radio: {
      ...list,
      logoUrl: "https://radio.example/logo.png",
      platformMetadata: {
        ...list.platformMetadata,
        artwork: "https://radio.example/album.jpg",
        currentTrackIndex: 1,
      } as Radio["platformMetadata"],
      streamUrl: "yt:two",
    },
    type: "track",
  });
  const artwork = [
    { src: "https://radio.example/album.jpg" },
    { src: "https://radio.example/logo.png" },
  ];
  expect(nowPlaying()).toEqual({ artwork, title: "two" });
  await decks.deck("deck-b").load({ radio: station("one"), type: "library" });
  expect(nowPlaying()).toEqual({ artwork, title: "two | Station one" });
});

describe("files", () => {
  const file = (name: string) => new File([], `${name}.mp3`);
  const loadFile = (given: File) =>
    given.name.startsWith("broken")
      ? Promise.reject(new Error("Failed to load audio file: broken"))
      : Promise.resolve(fileNamed(given.name.replace(".mp3", "")));

  test("are on their deck again when DJ mode comes back, until something else is", async () => {
    const releaseFileUrl = mock((_url: string) => undefined);
    const { a, close, keep, open, player, say } = openDecks({
      loadFile,
      releaseFileUrl,
    });
    const comeBack = () => {
      const session = getPlaybackSession("dj");
      if (session) {
        open(session, SPEAKERS);
      }
    };
    await a.load({ files: [file("a"), file("b")], type: "files" });
    player.change((mix) => edit(mix, "deck-a", { startAt: 33 }));
    keep();
    close();
    expect(releaseFileUrl).not.toHaveBeenCalled();
    comeBack();
    const { queue, startAt } = player.mix.channels["deck-a"] ?? {};
    expect(queue?.entries.map(({ radio }) => radio.streamUrl)).toEqual([
      "blob:a",
      "blob:b",
    ]);
    expect(startAt).toBe(33);
    expect(releaseFileUrl).not.toHaveBeenCalled();
    await a.load({ radio: station("one"), type: "library" });
    say("deck-a", { status: "playing" });
    expect(releaseFileUrl.mock.calls).toEqual([["blob:a"], ["blob:b"]]);
  });

  test("that gave way to another one don't wait for DJ mode to come back", async () => {
    const releaseFileUrl = mock((_url: string) => undefined);
    const { a, close, say } = openDecks({ loadFile, releaseFileUrl });
    await a.load({ file: file("one"), type: "file" });
    say("deck-a", { status: "playing" });
    await a.load({ file: file("two"), type: "file" });
    expect(releaseFileUrl).not.toHaveBeenCalled();
    close();
    expect(releaseFileUrl.mock.calls).toEqual([["blob:one"]]);
  });

  test("keep their address until no deck plays them", async () => {
    const releaseFileUrl = mock((_url: string) => undefined);
    const { a, say } = openDecks({ loadFile, releaseFileUrl });
    await a.load({ file: file("one"), type: "file" });
    say("deck-a", { status: "playing" });
    await a.load({ file: file("two"), type: "file" });
    expect(releaseFileUrl).not.toHaveBeenCalled();
    say("deck-a", { status: "playing" });
    expect(releaseFileUrl.mock.calls).toEqual([["blob:one"]]);
    await a.load({ autoPlay: false, radio: null, type: "track" });
    say("deck-a", { item: undefined, status: "idle" });
    expect(releaseFileUrl.mock.calls).toEqual([["blob:one"], ["blob:two"]]);
  });

  test("tell their form what is wrong with them, and the deck stays as it is", async () => {
    const { a } = openDecks({ loadFile });
    await a.load({ radio: station("one"), type: "library" });
    expect(await a.load({ file: file("broken"), type: "file" })).toEqual({
      message: "Failed to load audio file: broken",
      type: "failed",
    });
    expect(saved()?.radio?.id).toBe("one");
  });

  test("don't land on a deck that got something else meanwhile", async () => {
    const releaseFileUrl = mock((_url: string) => undefined);
    const { promise, resolve } = Promise.withResolvers<FileAudioMetadata>();
    const { a } = openDecks({ loadFile: () => promise, releaseFileUrl });
    const loading = a.load({ file: file("late"), type: "file" });
    await a.load({ radio: station("one"), type: "library" });
    resolve(fileNamed("late"));
    expect(await loading).toEqual({ type: "loaded" });
    expect(saved()?.radio?.id).toBe("one");
    expect(releaseFileUrl).toHaveBeenCalledWith("blob:late");
  });

  type Decks = ReturnType<typeof openDecks>;
  test.each([
    [
      "another station is on the deck",
      ({ a }: Decks) => a.load({ radio: station("two"), type: "library" }),
    ],
    ["DJ mode was left", ({ close }: Decks) => close()],
  ])("a folder that is read after %s leaves autoplay off", async (_, act) => {
    const { promise, resolve } = Promise.withResolvers<FileAudioMetadata>();
    const decks = openDecks({ loadFile: () => promise });
    decks.a.change({ enabled: false, type: "autoplay" });
    const loading = decks.a.load({ files: [file("late")], type: "files" });
    await act(decks);
    resolve(fileNamed("late"));
    expect(await loading).toEqual({ type: "loaded" });
    expect(saved()?.autoplay).toBe(false);
  });

  test("are off the deck after a reload, as their address is gone", async () => {
    const first = openDecks({ loadFile });
    await first.a.load({ file: file("one"), type: "file" });
    first.a.change({ enabled: true, type: "repeat" });
    first.a.change({ pan: 0.5, type: "pan" });
    first.close();
    updatePlaybackChannel("dj", "deck-a", (deck) => {
      deck.position = 33;
    });
    openDecks({ loadFile });
    expect(saved()).toMatchObject({ pan: 0.5, radio: null, repeat: false });
    expect(saved()?.position).toBeUndefined();
    expect(runtime().soundId).toBeNull();
  });

  test("a folder plays from its first file, and goes on", async () => {
    const { a, player } = openDecks({ loadFile });
    a.change({ enabled: false, type: "autoplay" });
    await a.load({ files: [file("b"), file("a")], type: "files" });
    const { playOn, queue } = player.mix.channels["deck-a"] ?? {};
    expect(playOn).toBe(true);
    expect(queue?.entries.map(({ radio }) => radio.streamUrl)).toEqual([
      "blob:a",
      "blob:b",
    ]);
  });
});

describe("two tabs", () => {
  /** This tab loads a station, and leaves the page. Then the other one does something. */
  const leave = async (theirs: Partial<Radio> | null) => {
    const { a, close, keep, player } = openDecks();
    await a.load({ radio: station("mine"), type: "library" });
    a.change({ pan: 0.5, type: "pan" });
    player.set("crossfader", 0.1);
    keep();
    close();
    updatePlaybackSession("dj", (draft) => {
      draft.crossfadePosition = 1;
    });
    updatePlaybackChannel("dj", "deck-a", (draft) => {
      draft.pan = 0;
      draft.radio = theirs && { ...station("theirs"), ...theirs };
    });
  };
  const onDeck = ({ player }: ReturnType<typeof openDecks>) =>
    current(player.mix.channels["deck-a"]?.queue ?? emptyQueue)?.radio.id;

  test.each([
    ["emptied it", null],
    ["put something else there", {}],
  ])(
    "a deck is as this tab had it after a reload, though the other one %s",
    async (_, theirs) => {
      using _storage = withStorage(undefined, "sessionStorage");
      await leave(theirs);
      const again = openDecks();
      expect(onDeck(again)).toBe("mine");
      expect(again.player.mix).toMatchObject({
        channels: { "deck-a": { pan: 0.5 } },
        crossfader: 0.1,
      });
      // It is still what they saved last.
      expect(saved()).toMatchObject({
        pan: 0,
        radio: theirs && { id: "theirs" },
      });
    }
  );

  test("a file that went with the page doesn't take the other tab's song along", async () => {
    using _storage = withStorage(undefined, "sessionStorage");
    const loadFile = () => Promise.resolve(fileNamed("mine"));
    const { a, close, keep } = openDecks({ loadFile });
    await a.load({ file: new File([], "mine.mp3"), type: "file" });
    keep();
    close();
    updatePlaybackChannel("dj", "deck-a", (draft) => {
      draft.radio = station("theirs");
    });
    expect(onDeck(openDecks({ loadFile }))).toBeUndefined();
    expect(saved()?.radio?.id).toBe("theirs");
  });

  const reset = () =>
    updatePlaybackSession("dj", (draft) => {
      draft.startedAt = Date.now();
      for (const deck of draft.channels) {
        deck.radio = null;
      }
    });

  test("a Reset while DJ mode is on here empties the decks for when it comes back", async () => {
    using _storage = withStorage(undefined, "sessionStorage");
    const { a, close, keep } = openDecks();
    await a.load({ radio: station("mine"), type: "library" });
    reset();
    keep();
    close();
    expect(onDeck(openDecks())).toBeUndefined();
  });

  test("a Reset empties the decks of every tab", async () => {
    using _storage = withStorage(undefined, "sessionStorage");
    await leave(null);
    reset();
    const again = openDecks();
    expect(onDeck(again)).toBeUndefined();
    // Nor does it come back later on.
    again.keep();
    again.close();
    expect(onDeck(openDecks())).toBeUndefined();
  });

  test("a page that goes right after an edit keeps its decks for the next one", async () => {
    using _storage = withStorage(undefined, "sessionStorage");
    const { a, keep } = openDecks();
    await a.load({ radio: station("mine"), type: "library" });
    keep();
    // As every page does when it goes.
    flushPlaybackSessionWrites();
    updatePlaybackChannel("dj", "deck-a", (draft) => {
      draft.radio = station("theirs");
    });
    expect(onDeck(openDecks())).toBe("mine");
  });

  test("after a crash a deck is as it was saved, not as when the page was last hidden", async () => {
    using _storage = withStorage(undefined, "sessionStorage");
    const { a, keep } = openDecks();
    await a.load({ radio: station("one"), type: "library" });
    keep();
    await a.load({ radio: station("two"), type: "library" });
    flushPlaybackSessionWrites();
    expect(onDeck(openDecks())).toBe("two");
  });

  test.each([
    ["is damaged", undefined],
    [
      "didn't fit",
      () => {
        throw new DOMException("It is full.", "QuotaExceededError");
      },
    ],
  ])(
    "a deck is as it was saved when what this tab kept %s",
    async (_, setItem) => {
      using _storage = withStorage(setItem, "sessionStorage");
      await leave({});
      if (!setItem) {
        sessionStorage.setItem(DESK_KEY, '{"id":"dj"}');
      }
      expect(onDeck(openDecks())).toBe("theirs");
    }
  );
});

describe("what the screen shows", () => {
  test("waiting for more of a track isn't loading it", async () => {
    const { a, decks, say } = openDecks();
    await a.load({ autoPlay: true, radio: playlist(), type: "track" });
    say("deck-a", { status: "loading" });
    expect(runtime()).toMatchObject({ isBuffering: false, isLoading: true });
    expect(decks.pendingTrack.getSnapshot()["deck-a"]).toBe("yt:one");
    say("deck-a", { status: "playing" });
    expect(runtime()).toMatchObject({ isBuffering: false, isLoading: false });
    expect(decks.pendingTrack.getSnapshot()["deck-a"]).toBeNull();
    // What was loaded still plays, and then it runs out.
    say("deck-a", { error: gone(), status: "playing" });
    expect(runtime()).toMatchObject({ isBuffering: false, isPlaying: true });
    expect(getDjError("deck-a")).toBeNull();
    say("deck-a", { buffering: true, error: gone(), status: "loading" });
    expect(runtime()).toMatchObject({ isBuffering: true, isPlaying: true });
    // It is still trying.
    expect(getDjError("deck-a")).toBeNull();
  });

  test("why a deck stopped, until it plays again", async () => {
    const { a, say } = openDecks();
    await a.load({ autoPlay: true, radio: station("one"), type: "track" });
    say("deck-a", { error: gone(), paused: true, status: "failed" });
    expect(getDjError("deck-a")).toBe("Couldn't reach it. Press Play again.");
    expect(runtime()).toMatchObject({ isPlaying: false });
    say("deck-a", { status: "playing" });
    expect(getDjError("deck-a")).toBeNull();
  });

  test("a browser that wants a tap offers Play, and that press doesn't pause it", async () => {
    const { a, decks, paused, played, say, tap } = openDecks();
    await a.load({ radio: station("one"), type: "library" });
    await decks.deck("deck-b").load({ radio: station("two"), type: "library" });
    paused.mockClear();
    say("deck-a", { status: "blocked" });
    say("deck-b", {
      // The last one couldn't take over, and the next one still loads.
      error: gone(),
      next: { id: "next", radio: station("next") },
      refused: { id: "last", radio: station("last") },
      status: "blocked",
    });
    for (const deckId of ["deck-a", "deck-b"]) {
      expect(runtime(deckId)).toMatchObject({
        isLoading: false,
        isPlaying: false,
      });
      expect(getDjError(deckId)).toBe("Press Play again.");
    }
    expect(decks.pendingTrack.getSnapshot()["deck-a"]).toBeNull();
    tap();
    expect(getDjError("deck-a")).toBeNull();
    // The button says Pause by the time its click comes.
    expect(runtime().isPlaying).toBe(true);
    await a.transport({ type: "pause" });
    expect(played).toHaveBeenCalledTimes(1);
    expect(paused).not.toHaveBeenCalled();
    say("deck-a", { paused: true, status: "paused" });
    await a.transport({ type: "pause" });
    expect(played).toHaveBeenCalledTimes(1);
  });

  test("a microphone that waits for a tap isn't one that is refused", async () => {
    const { a, say } = openDecks();
    await a.load({
      deviceId: "desk",
      deviceLabel: "Desk",
      type: "device-input",
    });
    say("deck-a", { status: "blocked" });
    expect(getDjError("deck-a")).toBe("Press Play again.");
  });

  test("that its effects are off, for as long as it plays without them", async () => {
    const { a, close, say } = openDecks();
    await a.load({ radio: station("one"), type: "library" });
    const slow = { effects: "failed", effectsProblem: "too-slow" } as const;
    const words = "Effects are off: this device is too slow.";
    say("deck-a", { ...slow, status: "loading" });
    expect(getDjError("deck-a:effects")).toBeNull();
    say("deck-a", { ...slow, status: "playing" });
    expect(getDjError("deck-a:effects")).toBe(words);
    expect(getDjError("deck-b:effects")).toBeNull();
    say("deck-a", { ...slow, buffering: true, status: "loading" });
    expect(getDjError("deck-a:effects")).toBe(words);
    say("deck-a", { effects: "starting", status: "playing" });
    expect(getDjError("deck-a:effects")).toBeNull();
    for (const [effectsProblem, why] of [
      ["not-loaded", "The effects couldn't load. Reload the page."],
      ["unsupported", "This browser can't run effects."],
      ["unknown-effect", "One of these effects isn't known here."],
    ] as const) {
      say("deck-a", { effects: "failed", effectsProblem, status: "playing" });
      expect(getDjError("deck-a:effects")).toBe(why);
    }
    // Of a deck that stands still nobody misses them.
    say("deck-a", { ...slow, paused: true, status: "paused" });
    expect(getDjError("deck-a:effects")).toBeNull();
    say("deck-a", { ...slow, status: "playing" });
    close();
    expect(getDjError("deck-a:effects")).toBeNull();
  });

  test("that effects don't reach a station which plays past them, while one is on", async () => {
    const { a, latency, player, say } = openDecks(
      {},
      { ...SPEAKERS, cueOutputId: "hp" }
    );
    await a.load({ radio: station("one"), type: "library" });
    const words = "Effects don't reach this station here.";
    const past = { status: "playing", without: ["mixing"] } as const;
    say("deck-a", past);
    expect(getDjError("deck-a:effects")).toBeNull();
    for (const [on, off] of [
      [
        { type: "pan", pan: 0.5 },
        { type: "pan", pan: 0 },
      ],
      [
        { type: "channel-filter", value: -0.4 },
        { type: "channel-filter", value: 0 },
      ],
      [
        { enabled: true, type: "cue" },
        { enabled: false, type: "cue" },
      ],
    ] as const) {
      a.change(on);
      expect(getDjError("deck-a:effects")).toBe(words);
      a.change(off);
      expect(getDjError("deck-a:effects")).toBeNull();
    }
    const effect = createDefaultEffectConfig("delay", "echo", 0);
    const isOn = (enabled: boolean) =>
      a.change({
        change: { effectId: "echo", patch: { enabled }, type: "update" },
        type: "effect",
      });
    a.change({ change: { effect, type: "add" }, type: "effect" });
    isOn(false);
    expect(getDjError("deck-a:effects")).toBeNull();
    isOn(true);
    expect(getDjError("deck-a:effects")).toBe(words);
    a.change({ type: "effects-dry-wet", value: 0 });
    expect(getDjError("deck-a:effects")).toBeNull();
    a.change({ type: "effects-dry-wet", value: 1 });
    // As Safari has it while a finger still turns the first knob.
    latency.mockReturnValue(undefined);
    say("deck-a", past);
    expect(getDjError("deck-a:effects")).toBeNull();
    latency.mockReturnValue(0);
    say("deck-a", { ...past, effects: "starting" });
    expect(getDjError("deck-a:effects")).toBeNull();
    say("deck-a", { ...past, effects: "failed" });
    expect(getDjError("deck-a:effects")).toBe(words);
    say("deck-a", { effects: "running", status: "playing" });
    expect(getDjError("deck-a:effects")).toBeNull();
    await a.load({ radio: playlist(), type: "track" });
    say("deck-a", { ...past, effects: "failed" });
    expect(getDjError("deck-a:effects")).toBe(
      "Effects don't reach this track here."
    );
    // A CUE from before, without headphones now, asks for nothing.
    player.set("deck-a:cue", true);
    player.change((mix) => ({ ...mix, outputs: { cue: { deviceId: null } } }));
    a.change({ change: { effectId: "echo", type: "remove" }, type: "effect" });
    say("deck-a", past);
    expect(getDjError("deck-a:effects")).toBeNull();
  });

  test("that a link is a station, once its server says so", async () => {
    const { a, resolve, say } = openDecks();
    const url = "https://radio.test/audio.mp3";
    const link: Radio = {
      ...station("audio"),
      platformMetadata: {
        displayName: "audio",
        duration: 0,
        fileName: "audio.mp3",
        fileSize: 0,
        isLocal: false,
        itemType: "track",
        mimeType: "audio/mpeg",
        platform: "static-audio",
        streamUrl: url,
        url,
      },
      streamUrl: url,
    };
    await a.load({ radio: link, type: "track" });
    // Nobody knows yet, so kit asks.
    expect(await resolve("deck-a")).toMatchObject({
      success: { live: undefined },
    });
    const past = { status: "playing", without: ["mixing"] } as const;
    say("deck-a", past);
    expect(getPlaybackChannelRuntime("deck-a").isStation).toBeFalse();
    say("deck-a", { ...past, effects: "failed", live: true });
    expect(getPlaybackChannelRuntime("deck-a").isStation).toBeTrue();
    expect(getDjError("deck-a:effects")).toBe(
      "Effects don't reach this station here."
    );
  });

  test("that Apple is the reason, only where it is", async () => {
    const { a, say } = openDecks();
    const why = async (
      radio: Radio,
      state: Parameters<typeof say>[1],
      userAgent: string
    ) => {
      pretendBrowser(userAgent);
      await a.load({ radio, type: "track" });
      say("deck-a", { effects: "failed", status: "playing", ...state });
      return getDjError("deck-a:effects");
    };
    const past = { without: ["mixing"] } as const;
    const iPhone = "(iPhone; CPU iPhone OS 27_0) AppleWebKit/605 CriOS/161";
    const safari = "(Macintosh) AppleWebKit/605 Version/27.0 Safari/605";
    const onPhone = "iPhones can't add effects here. Get a serious phone.";
    const onMac = "Safari can't add effects here. Use a serious browser.";
    // A server that lets no page read it does so in every browser, to stations and files.
    const dry = "Effects don't reach this";
    expect(await why(station("one"), past, iPhone)).toBe(
      `${dry} station here.`
    );
    expect(await why(station("one"), past, CHROME)).toBe(
      `${dry} station here.`
    );
    expect(await why(playlist(), past, iPhone)).toBe(`${dry} track here.`);
    const url = "https://radio.test/one.m3u8";
    expect(await why(playlist(), { ...past, url }, iPhone)).toBe(onPhone);
    expect(await why(playlist(), { ...past, url }, safari)).toBe(onMac);
    expect(await why(playlist(), { ...past, url }, CHROME)).toContain(dry);
    const cant = { effectsProblem: "unsupported" } as const;
    expect(await why(playlist(), cant, safari)).toBe(onMac);
    expect(await why(playlist(), cant, CHROME)).toContain("This browser");
    const missing = { effectsProblem: "not-loaded" } as const;
    expect(await why(playlist(), missing, iPhone)).toContain("load");
  });

  test("that its effects are off, apart from why something else doesn't play", async () => {
    const { a, player, say } = openDecks();
    await a.load({ radio: station("one"), type: "library" });
    const playing = {
      effects: "failed",
      effectsProblem: "too-slow",
      status: "playing",
    } as const;
    say("deck-a", playing);
    expect(getDjError("deck-a")).toBeNull();
    const refused = player.state.channels["deck-a"]?.item;
    say("deck-a", { ...playing, error: gone(), refused });
    expect(getDjError("deck-a")).toBe("Couldn't reach it. Try another one.");
    expect(getDjError("deck-a:effects")).toContain("too slow");
  });

  test("that the headphones are unplugged, until they are back", () => {
    const { sayOutputs } = openDecks();
    sayOutputs({ cue: { state: "unplugged" }, main: { state: "running" } });
    expect(getDjError()).toContain("headphones were unplugged");
    sayOutputs({ cue: { state: "running" }, main: { state: "running" } });
    expect(getDjError()).toBeNull();
    const failed = (code: "DEVICE_FAILED" | "USER_GESTURE_REQUIRED") => ({
      error: new AudioRoutingError({ code, message: "The speaker is busy" }),
      state: "failed" as const,
    });
    // The next tap opens it.
    sayOutputs({ main: failed("USER_GESTURE_REQUIRED") });
    expect(getDjError()).toBeNull();
    sayOutputs({ main: failed("DEVICE_FAILED") });
    expect(getDjError()).toBe("The speaker is busy");
    sayOutputs({ main: { state: "running" } });
    expect(getDjError()).toBeNull();
  });

  test("that a deck has nothing left to play, and not when it is paused", async () => {
    const { a, say } = openDecks();
    await a.load({ autoPlay: true, radio: station("one"), type: "track" });
    say("deck-a", { paused: true, status: "paused" });
    expect(runtime().hasEnded).toBe(false);
    say("deck-a", { paused: true, status: "ended" });
    expect(runtime()).toMatchObject({ hasEnded: true, isPlaying: false });
    say("deck-a", { status: "playing" });
    expect(runtime().hasEnded).toBe(false);
  });

  test("nothing any more once DJ mode is left", async () => {
    const { a, close, closed, decks, say } = openDecks();
    await a.load({ radio: station("one"), type: "library" });
    say("deck-a", { status: "loading" });
    const { streamUrl } = station("one");
    expect(decks.pendingTrack.getSnapshot()["deck-a"]).toBe(streamUrl);
    close();
    expect(closed).toHaveBeenCalledTimes(1);
    expect(decks.pendingTrack.getSnapshot()["deck-a"]).toBeNull();
    expect(runtime()).toMatchObject({ isPlaying: false, soundId: null });
    expect(saved()?.radio?.id).toBe("one");
    // A knob's last move comes a moment later.
    a.change({ type: "volume", volume: 0.1 });
    await a.transport({ type: "play" });
    expect(await a.load({ radio: null, type: "radio" })).toEqual({
      type: "loaded",
    });
    expect(saved()).toMatchObject({ radio: { id: "one" }, volume: 1 });
  });
});
