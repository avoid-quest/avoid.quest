import { beforeEach, expect, mock, test } from "bun:test";

import type { Player } from "@avoid.quest/media/player";
import { Effect } from "effect";
import { JSDOM } from "jsdom";

import {
  getAudioSettings,
  getDelaySettings,
  settingsCollection,
} from "@/lib/collections/settings";
import {
  applyMainOutputDevice,
  autoCompensateLatency,
  setCrossfadePosition,
  setDjTempo,
  setHeadphoneVolume,
  setMasterVolume,
} from "@/lib/dj-actions";
import { acquireScopedSync } from "@/lib/effect-scope";

import { leadStore, modes } from "./current";
import { followSpeakers, lendPlayer } from "./player";
import type { ModeOptions } from "./player";
import type { DeckTrack } from "./track";

const resolve: ModeOptions["resolve"] = () => Effect.never;
const borrow = (id: string, onChange?: (now: Player<DeckTrack>) => void) =>
  acquireScopedSync(
    lendPlayer({ mix: { channels: { [id]: {} } }, onChange, resolve })
  );
const channels = () => Object.keys(modes.player?.mix.channels ?? {});

beforeEach(async () => {
  await settingsCollection.stateWhenReady();
  for (const id of settingsCollection.state.keys()) {
    settingsCollection.delete(id);
  }
});

test("every mode gets the same player, and only the one that is on hears of it", () => {
  const heard = mock(() => undefined);
  const first = borrow("deck-a", heard);
  expect(channels()).toEqual(["deck-a"]);
  expect(heard).toHaveBeenCalled();
  first.release();
  expect(modes.player).toBeUndefined();
  expect(first.value.mix.channels).toEqual({});

  heard.mockClear();
  const second = borrow("single");
  expect(second.value).toBe(first.value);
  expect(channels()).toEqual(["single"]);
  expect(heard).not.toHaveBeenCalled();
  second.release();
});

test("a mode that lets go late leaves the next one alone", () => {
  const first = borrow("deck-a");
  const second = borrow("single");
  first.release();
  expect(channels()).toEqual(["single"]);
  second.release();
  expect(modes.player).toBeUndefined();
});

const choose = (deviceId: string) =>
  settingsCollection.update("app-settings", (draft) => {
    if (draft.audio) {
      draft.audio.mainOutputId = deviceId;
    }
  });

test("a mode follows the speakers for as long as it wants", () => {
  settingsCollection.insert({
    audio: { cueOutputId: null, mainOutputId: "default" },
    id: "app-settings",
    player: { mode: "single", restoreStateOnLoad: true },
  });
  const heed = mock((_settings: object) => undefined);
  const stop = followSpeakers(heed);
  choose("hall");
  expect(heed).toHaveBeenLastCalledWith({
    cueDelayMs: 0,
    cueOutputId: null,
    mainDelayMs: 0,
    mainOutputId: "hall",
  });
  stop();
  heed.mockClear();
  choose("kitchen");
  expect(heed).not.toHaveBeenCalled();
});

/** Speakers that this page has, and what an `<audio>` says of any. */
const installSpeakers = (...ids: string[]) => {
  const list = ids.map((deviceId) => ({
    deviceId,
    groupId: "",
    kind: "audiooutput",
    label: deviceId,
  }));
  const media = Object.assign(new EventTarget(), {
    enumerateDevices: () => Promise.resolve(list),
  });
  const devices = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
  const { Audio } = globalThis;
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: media,
  });
  Reflect.set(
    globalThis,
    "Audio",
    class {
      setSinkId = () => Promise.resolve();
    }
  );
  return () => {
    globalThis.Audio = Audio;
    if (devices) {
      Object.defineProperty(navigator, "mediaDevices", devices);
    } else {
      Reflect.deleteProperty(navigator, "mediaDevices");
    }
  };
};

test("a speaker that isn't there is refused before anything is saved or played", async () => {
  settingsCollection.insert({
    audio: { cueOutputId: null, mainOutputId: "default" },
    id: "app-settings",
    player: { mode: "single", restoreStateOnLoad: true },
  });
  const uninstall = installSpeakers("hall");
  // As in a tab that opened in DJ mode or Node: Single was never there.
  const lent = borrow("deck-a");
  try {
    await applyMainOutputDevice("hall");
    expect(getAudioSettings().mainOutputId).toBe("hall");
    await expect(applyMainOutputDevice("kitchen")).rejects.toMatchObject({
      code: "NO_DEVICE",
    });
    expect(getAudioSettings().mainOutputId).toBe("hall");
  } finally {
    lent.release();
    uninstall();
  }
  expect(modes.setSpeakers).toBeUndefined();
});

test("the mixer of DJ mode moves the player", () => {
  const lent = acquireScopedSync(
    lendPlayer({
      mix: { channels: {}, outputs: { cue: {}, direct: {}, main: {} } },
      resolve,
    })
  );
  try {
    setCrossfadePosition(0.2);
    setDjTempo(90);
    setHeadphoneVolume(0.4);
    setMasterVolume(0.7);
    expect(lent.value.mix).toMatchObject({
      crossfader: 0.2,
      outputs: {
        cue: { volume: 0.4 },
        // A microphone goes this way, and follows the same fader.
        direct: { volume: 0.7 },
        main: { volume: 0.7 },
      },
      tempo: 90,
    });
  } finally {
    lent.release();
  }
});

test("the delay is what the player says of itself, and none where it has nothing to measure", async () => {
  settingsCollection.insert({
    audio: { cueOutputId: null, mainOutputId: "default" },
    id: "app-settings",
    player: { mode: "dj", restoreStateOnLoad: true },
  });
  const lent = borrow("deck-a");
  const latency = mock((): number | undefined => undefined);
  modes.player = { ...lent.value, latency };
  try {
    expect(await autoCompensateLatency()).toBeNull();
    latency.mockReturnValue(0.0449);
    expect(await autoCompensateLatency()).toBe(45);
    expect(getDelaySettings().mainDelayMs).toBe(45);
  } finally {
    lent.release();
  }
});

test("tells what is on only while a mode is on, and leaves the mix as it was", () => {
  expect(modes.tellOnAir).toBeUndefined();
  const { release, value } = borrow("single");
  const { mix } = value;
  modes.tellOnAir?.(
    { name: "One", streamUrl: "https://radio.example/one" },
    { title: "Night" }
  );
  expect(value.mix).toEqual(mix);
  expect(value.mix).not.toBe(mix);
  release();
  expect(modes.tellOnAir).toBeUndefined();
  // Nothing plays, so there is nothing to follow.
  expect(leadStore.state).toEqual({ isPlaying: false, radio: null });
});

const tell = (name: string, title: string) =>
  modes.tellOnAir?.(
    { name, streamUrl: `https://radio.example/${name}` },
    { images: [{ url: `https://radio.example/${title}.jpg` }], title }
  );

test("another station shows at once, and its next show once the picture is there", () => {
  const { Image } = globalThis;
  const { window } = new JSDOM("");
  const pictures: HTMLImageElement[] = [];
  Reflect.set(globalThis, "Image", function image() {
    const picture = window.document.createElement("img");
    pictures.push(picture);
    return picture;
  });
  const { release, value } = borrow("single");
  /** Whether the lock screen is asked for again. */
  const asks = (act: () => void) => {
    const { mix } = value;
    act();
    return value.mix !== mix;
  };
  const arrive = () => pictures.at(-1)?.dispatchEvent(new window.Event("load"));
  try {
    expect(asks(() => tell("two", "Night"))).toBe(true);
    arrive();
    expect(asks(() => tell("two", "Morning"))).toBe(false);
    expect(asks(arrive)).toBe(true);
    expect(asks(() => tell("three", "Noon"))).toBe(true);
  } finally {
    globalThis.Image = Image;
    release();
  }
});
