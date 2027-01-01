import { expect, test } from "bun:test";

import { z } from "zod";

import type { PlatformMetadata } from "@/lib/platform-types";
import { keepDesk, keptDesk } from "@/lib/player/kept-desk";
import { recordOf } from "@/lib/test-values";

import {
  buildDjSessionFromLegacyState,
  parsePlaybackSessionRecord,
} from "./playback-sessions";
import { platformMetadataSchema } from "./schemas";
import { createRowStorage } from "./stored-rows";

const KEY = "rows";
const track = {
  name: "cane",
  streamUrl: "page:https://radioblackout.org/podcast/cane/",
  url: "https://radioblackout.org/podcast/cane/",
};
const SOURCES = {
  "a Mixcloud playlist": {
    itemType: "playlist",
    name: "Best of",
    platform: "mixcloud",
    tracks: [track],
    url: "https://www.mixcloud.com/NTSRadio/playlists/best-of/",
  },
  "a Mixcloud user": {
    itemType: "user",
    name: "NTS Radio",
    platform: "mixcloud",
    tracks: [track],
    url: "https://www.mixcloud.com/NTSRadio/",
  },
  "a show": {
    itemType: "show",
    name: "ARSIDER",
    platform: "radio-shows",
    trackCount: 1,
    tracks: [track],
    url: "https://radioblackout.org/shows/arsider",
  },
  "an episode without a name": {
    duration: 3600,
    itemType: "episode",
    platform: "radio-shows",
    url: "https://lyl.live/episode/ghettology-3",
  },
} satisfies Record<string, PlatformMetadata>;

/** What the release of 24 December 2026 takes of a file, and of a Mixcloud show. */
const olderSchema = z.discriminatedUnion("platform", [
  z
    .object({
      fileName: z.string(),
      itemType: z.enum(["track", "playlist"]),
      platform: z.literal("static-audio"),
      url: z.string(),
    })
    .loose(),
  z
    .object({
      itemType: z.literal("show"),
      platform: z.literal("mixcloud"),
      url: z.string(),
    })
    .loose(),
]);

const deckRow = z.looseObject({
  channels: z.tuple([
    z.looseObject({
      radio: z.looseObject({ platformMetadata: z.looseObject({}) }),
    }),
  ]),
});

const patchRow = z.object({
  graph: z.object({
    nodes: z.tuple([z.object({ data: z.record(z.string(), z.unknown()) })]),
  }),
});

/** Saves a row; what is in the browser then, and what a page reads of it. */
function saveRow(data: { id: string } & Record<string, unknown>) {
  const texts = new Map<string, string>();
  const open = () =>
    createRowStorage(
      {
        getItem: (key) => texts.get(key) ?? null,
        removeItem: (key) => texts.delete(key),
        setItem: (key, text) => texts.set(key, text),
      },
      ({ id }) => id
    );
  const name = `s:${data.id}`;
  open().setItem(KEY, JSON.stringify({ [name]: { data, versionKey: "1" } }));
  const dataIn = (text: string | null | undefined) =>
    z.object({ data: z.unknown() }).parse(recordOf(text)[name]).data;
  return {
    read: () => dataIn(open().getItem(KEY)),
    save: (next: unknown) =>
      texts.set(
        KEY,
        JSON.stringify({ [name]: { data: next, versionKey: "2" } })
      ),
    saved: () => dataIn(texts.get(KEY)),
  };
}

const sourceIn = (row: unknown) =>
  deckRow.parse(row).channels[0].radio.platformMetadata;

function saveDeck(platformMetadata: PlatformMetadata) {
  const radio = {
    name: "A deck",
    platformMetadata,
    streamUrl: "https://a.b/c",
  };
  const deck = { channels: [{ id: "deck-a", radio }], id: "dj" };
  const { read, save, saved } = saveRow(deck);
  return {
    read: () => sourceIn(read()),
    saveAsOlder: () => {
      const row = deckRow.parse(saved());
      row.channels[0].radio.platformMetadata = olderSchema.parse(sourceIn(row));
      save(row);
    },
    saved: () => sourceIn(saved()),
  };
}

test.each(Object.entries(SOURCES))(
  "%s stays whole when an older release saves it",
  (_, source) => {
    const deck = saveDeck(source);
    expect(olderSchema.safeParse(source).success).toBe(false);
    expect(olderSchema.safeParse(deck.saved()).success).toBe(true);
    // That release shows its tracks, too.
    expect(deck.saved().itemType).toBe(
      "tracks" in source ? "playlist" : "track"
    );
    deck.saveAsOlder();
    expect(deck.read()).toEqual(source);
    expect(platformMetadataSchema.safeParse(deck.read()).success).toBe(true);
  }
);

test("a source that every release knows is saved as it is", () => {
  const show: PlatformMetadata = {
    itemType: "show",
    platform: "mixcloud",
    url: "https://www.mixcloud.com/spartacus/party-time/",
  };
  const deck = saveDeck(show);
  expect(deck.saved()).toEqual(show);
  expect(deck.read()).toEqual(show);
});

test("a Track that searches past shows is saved as one without that filter", () => {
  const { read, saved } = saveRow({
    graph: { nodes: [{ data: { searchPlatform: "radio-shows", volume: 1 } }] },
    id: "node",
  });
  // Older releases drop a whole patch for a filter they don't know.
  expect(
    patchRow.parse(saved()).graph.nodes[0].data.searchPlatform
  ).toBeUndefined();
  expect(patchRow.parse(read()).graph.nodes[0].data).toEqual({
    searchPlatform: "radio-shows",
    volume: 1,
  });
});

test("the decks that a tab keeps are as good for an older release", () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  const texts = new Map<string, string>();
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => texts.get(key) ?? null,
      setItem: (key: string, text: string) => texts.set(key, text),
    },
  });
  try {
    const saved = buildDjSessionFromLegacyState();
    const [deckA, ...others] = saved.channels;
    const radio = {
      name: "ARSIDER",
      platformMetadata: SOURCES["a show"],
      streamUrl: "https://a.b/c",
    };
    const desk = parsePlaybackSessionRecord({
      ...saved,
      channels: [{ ...deckA, radio }, ...others],
    });
    keepDesk(desk);
    const [text] = texts.values();
    expect(text).toContain('"platform":"static-audio"');
    expect(keptDesk(saved)).toEqual(desk);
  } finally {
    if (before) {
      Object.defineProperty(globalThis, "sessionStorage", before);
    } else {
      Reflect.deleteProperty(globalThis, "sessionStorage");
    }
  }
});
