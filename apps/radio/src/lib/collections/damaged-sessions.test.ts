import { expect, test } from "bun:test";
import { resolve } from "node:path";

import { z } from "zod";

import { offEffect } from "@/lib/audio/effects/effects.fixture";

import { withOldEffects } from "./stored-retired-effects";

/**
 * A page of its own, as the sessions collection picks its storage when its
 * module loads. Every damaged session comes as a write from another tab, and
 * then this tab saves a change to it.
 */
const PAGE = `
const state = new Map();
const localStorage = {
  clear: () => state.clear(), getItem: (key) => state.get(key) ?? null,
  key: (index) => [...state.keys()][index] ?? null, get length() { return state.size; },
  removeItem: (key) => state.delete(key), setItem: (key, value) => state.set(key, value),
};
const sessionStorage = { ...localStorage, getItem: () => null, setItem: () => {} };
const window = Object.assign(new EventTarget(), { localStorage, sessionStorage });
for (const [key, value] of Object.entries({ localStorage, sessionStorage, window })) Object.defineProperty(globalThis, key, { configurable: true, value });
const KEY = "radio-app-playback-sessions";
const sessions = await import("./src/lib/collections/playback-sessions.ts");
await sessions.initializePlaybackSessions();
const results = [];
for (const [index, damaged] of JSON.parse(process.env.DAMAGED).entries()) {
  const text = JSON.stringify({ ["s:" + damaged.id]: { data: damaged, versionKey: "tab-" + index } });
  localStorage.setItem(KEY, text);
  window.dispatchEvent(Object.assign(new Event("storage"), { key: KEY, storageArea: localStorage }));
  await new Promise((done) => setTimeout(done, 5));
  const opened = sessions.getPlaybackSession(damaged.id);
  sessions.updatePlaybackSession(damaged.id, (draft) => { draft.headphoneVolume = 0.25; });
  await new Promise((done) => setTimeout(done, 5));
  const saved = JSON.parse(localStorage.getItem(KEY))["s:" + damaged.id].data;
  results.push({ hasBackup: [...state].some(([key, value]) => key.startsWith(KEY + ":corrupt") && value === text), opened, saved });
}
console.log("RESULT" + JSON.stringify(results));
process.exit(0);
`;

const radio = { id: "s", name: "Song", streamUrl: "https://a.test/song.mp3" };
const compressor = offEffect("Compressor", "comp", 0);
const deck = (id: "deck-a" | "deck-b", more: object = {}) => ({
  autoplay: false,
  channelFilter: 0.5,
  cueEnabled: true,
  effects: [compressor],
  effectsDryWet: 0.5,
  filter: { enabled: false, frequency: 500, gain: 0, Q: 1, type: "lowpass" },
  id,
  muted: false,
  order: id === "deck-a" ? 0 : 1,
  pan: 0.5,
  radio,
  repeat: true,
  role: id,
  speed: 1.25,
  volume: 0.5,
  ...more,
});
const session = (more: object = {}) => ({
  activeChannelId: null,
  channels: [deck("deck-a"), deck("deck-b")],
  crossfadePosition: 0.25,
  headphoneVolume: 1,
  id: "dj",
  masterVolume: 0.5,
  tempo: 128,
  ...more,
});
const deckA = (more: object) =>
  session({ channels: [deck("deck-a", more), deck("deck-b")] });
const EMPTY_DECK = { effects: [], radio: null, volume: 1 };

/** What is damaged, the session as saved, and as it opens. */
const CASES: [string, object, object][] = [
  [
    "an effect that Radio doesn't know",
    deckA({
      effects: [{ ...compressor, id: "x", type: "wonder" }, compressor],
    }),
    deckA({}),
  ],
  ["an empty effect", deckA({ effects: [null, compressor] }), deckA({})],
  ["no list of effects", deckA({ effects: "none" }), deckA({ effects: [] })],
  ["a volume that is a word", deckA({ volume: "loud" }), deckA({ volume: 1 })],
  [
    "a deck with little left",
    session({
      channels: [{ id: "deck-a", radio, volume: "loud" }, deck("deck-b")],
    }),
    session({
      channels: [{ ...EMPTY_DECK, id: "deck-a", radio }, deck("deck-b")],
    }),
  ],
  [
    "a song from a place that Radio doesn't know",
    deckA({ radio: { ...radio, platformMetadata: { platform: "tape" } } }),
    deckA({}),
  ],
  [
    "a song without a name",
    deckA({ radio: { streamUrl: radio.streamUrl } }),
    deckA({ radio: null }),
  ],
  [
    "a deck that is gone",
    session({ channels: [null, deck("deck-b")] }),
    session({ channels: [{ ...EMPTY_DECK, id: "deck-a" }, deck("deck-b")] }),
  ],
  [
    "both decks gone",
    session({ channels: undefined }),
    session({
      channels: [
        { ...EMPTY_DECK, id: "deck-a" },
        { ...EMPTY_DECK, id: "deck-b" },
      ],
    }),
  ],
  [
    "a master level that is a word",
    session({ masterVolume: "loud" }),
    session({ masterVolume: 1 }),
  ],
  [
    "Single's volume",
    {
      ...session({ id: "single" }),
      channels: [
        deck("deck-a", {
          id: "single-a",
          role: "single-primary",
          volume: null,
        }),
      ],
    },
    { channels: [{ id: "single-a", radio, volume: 1 }], id: "single" },
  ],
];

test("a damaged session opens with all that is good in it, and saves again", async () => {
  const page = Bun.spawn([process.execPath, "-e", PAGE], {
    cwd: resolve(import.meta.dir, "../../.."),
    env: {
      ...process.env,
      DAMAGED: JSON.stringify([session(), ...CASES.map(([, saved]) => saved)]),
    },
    stderr: "pipe",
    stdout: "pipe",
  });
  const [output, errors] = await Promise.all([
    new Response(page.stdout).text(),
    new Response(page.stderr).text(),
  ]);
  const line = output.split("\n").find((entry) => entry.startsWith("RESULT"));
  if (!line) {
    throw new Error(`${output}\n${errors}`);
  }
  const [good, ...damaged] = z
    .array(z.looseObject({}))
    .parse(JSON.parse(line.slice("RESULT".length)));
  // Nothing is damaged, so nothing is changed or copied.
  expect(good).toMatchObject({ hasBackup: false, opened: session() });
  for (const [index, [what, , opened]] of CASES.entries()) {
    expect({ what, ...damaged[index] }).toMatchObject({
      hasBackup: true,
      opened,
      saved: { ...withOldEffects({ ...opened }), headphoneVolume: 0.25 },
      what,
    });
  }
});
