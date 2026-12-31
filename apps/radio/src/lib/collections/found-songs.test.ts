import {
  afterEach,
  beforeEach,
  expect,
  jest,
  setSystemTime,
  test,
} from "bun:test";

import { moduleOf, recordOf } from "@/lib/test-values";

const STORAGE_KEY = "radio-found-songs";
const HOUR = 60 * 60 * 1000;
const START = Date.UTC(2026, 11, 23, 21);
const originals = ["window", "localStorage"].map(
  (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const
);
const data = new Map<string, string>();
let isFull = false;
let loads = 0;
let songs: typeof import("./found-songs");

/** Opens the page again: a new module over the same storage. */
async function open() {
  await songs?.foundSongsCollection.cleanup();
  loads += 1;
  songs = moduleOf(
    await import(`./found-songs.ts?load=${loads}`),
    "foundSongsCollection"
  );
}

beforeEach(async () => {
  data.clear();
  isFull = false;
  const localStorage = {
    getItem: (key: string) => data.get(key) ?? null,
    removeItem: (key: string) => data.delete(key),
    setItem: (key: string, value: string) => {
      if (isFull) {
        throw new Error("QuotaExceededError");
      }
      data.set(key, value);
    },
  };
  for (const [key, value] of Object.entries({
    localStorage,
    window: Object.assign(new EventTarget(), { localStorage }),
  })) {
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  jest.useFakeTimers({ now: START });
  await open();
});

afterEach(async () => {
  await songs.foundSongsCollection.cleanup();
  jest.useRealTimers();
  for (const [key, descriptor] of originals) {
    if (descriptor) {
      Object.defineProperty(globalThis, key, descriptor);
    } else {
      Reflect.deleteProperty(globalThis, key);
    }
  }
});

const XTAL = { artist: "Aphex Twin", title: "Xtal" };
const kept = () =>
  songs.getFoundSongs().map(({ station, title }) => `${title} on ${station}`);

test("keeps a song with its station and time, newest first, also for the next visit", async () => {
  const xtal = {
    ...XTAL,
    artworkUrl: "https://a.test/1.jpg",
    originalTitle: "クスタル",
  };
  songs.keepSong(xtal, "NTS 1");
  setSystemTime(START + 1000);
  songs.keepSong({ title: "Naima" }, "FIP");
  await jest.advanceTimersByTimeAsync(0);
  await open();
  expect(kept()).toEqual(["Naima on FIP", "Xtal on NTS 1"]);
  expect(songs.getFoundSongs()[1]).toEqual({
    ...xtal,
    foundAt: START,
    id: expect.any(String),
    station: "NTS 1",
  });
});

test("the same song in the same show is kept once", () => {
  songs.keepSong(XTAL, "NTS 1");
  setSystemTime(START + 2 * HOUR);
  songs.keepSong(XTAL, "NTS 1");
  expect(kept()).toEqual(["Xtal on NTS 1"]);
  songs.keepSong(XTAL, "FIP");
  songs.keepSong({ ...XTAL, artist: "Somebody else" }, "NTS 1");
  expect(kept()).toHaveLength(3);
  setSystemTime(START + 24 * HOUR);
  songs.keepSong(XTAL, "NTS 1");
  expect(kept()).toHaveLength(4);
});

test("the oldest go when there are too many", async () => {
  for (let index = 0; index < 303; index += 1) {
    setSystemTime(START + index);
    songs.keepSong({ title: `Song ${index}` }, "FIP");
    // biome-ignore lint/performance/noAwaitInLoops: one after the other, as a listener asks
    await jest.advanceTimersByTimeAsync(0);
  }
  expect(kept()).toHaveLength(300);
  expect(kept().at(-1)).toBe("Song 3 on FIP");
  await open();
  expect(kept()).toHaveLength(300);
});

test("what isn't a song is left out and doesn't stop the rest", async () => {
  songs.keepSong(XTAL, "NTS 1");
  await jest.advanceTimersByTimeAsync(0);
  const stored = recordOf(data.get(STORAGE_KEY));
  stored["s:broken"] = { data: { id: "broken" }, versionKey: "1" };
  data.set(STORAGE_KEY, JSON.stringify(stored));
  await open();
  expect(kept()).toEqual(["Xtal on NTS 1"]);
  data.set(STORAGE_KEY, "{not json");
  await open();
  expect(kept()).toEqual([]);
  songs.keepSong(XTAL, "NTS 1");
  expect(kept()).toEqual(["Xtal on NTS 1"]);
});

test("a full storage keeps the song for this visit, beside the ones from before", async () => {
  songs.keepSong(XTAL, "NTS 2");
  await jest.advanceTimersByTimeAsync(5);
  isFull = true;
  songs.keepSong(XTAL, "NTS 1");
  await jest.advanceTimersByTimeAsync(5);
  expect(kept().toSorted()).toEqual(["Xtal on NTS 1", "Xtal on NTS 2"]);
});
