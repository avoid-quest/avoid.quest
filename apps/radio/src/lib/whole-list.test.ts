import { describe, expect, mock, test } from "bun:test";

import { abortReason } from "@/lib/abort";
import type {
  OpenedList,
  SourceListPage,
  UnifiedSearchResult,
} from "@/lib/platform-types";

import { readWholeList } from "./whole-list";

const LABEL = "https://hyperdub.bandcamp.com/";
const YOUTUBE = "https://www.youtube.com/playlist?list=PL1234567890ab";
const albumUrl = (name: string) => `${LABEL}album/${name}`;

const song = (
  name: string,
  more: Partial<UnifiedSearchResult> = {}
): UnifiedSearchResult => ({
  artist: "Burial",
  duration: 60,
  id: `bandcamp-${name}`,
  platform: "bandcamp",
  title: name,
  type: "track",
  url: `${LABEL}track/${name}`,
  ...more,
});
const album = (name: string): UnifiedSearchResult => ({
  artist: "",
  id: `bandcamp-${name}`,
  isList: true,
  platform: "bandcamp",
  title: name,
  type: "album",
  url: albumUrl(name),
});
const songs = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, at) => song(`${prefix}${at}`));

/** A list and those in it, by link and cursor. One that isn't there can't be read. */
function pagesOf(
  pages: Record<string, SourceListPage>,
  about: Partial<OpenedList> = {}
) {
  const pageAt = (key: string) => {
    const page = pages[key];
    return page ? Promise.resolve(page) : Promise.reject(new Error("Not now."));
  };
  return {
    open: mock(async (url: string) => ({
      page: await pageAt(url),
      title: "Hyperdub",
      type: "artist" as const,
      url,
      ...about,
    })),
    readLists: mock((urls: string[]) =>
      Promise.resolve(urls.map((url) => pages[url] ?? null))
    ),
    readPage: mock((url: string, cursor: string) => pageAt(url + cursor)),
  };
}
const read = async (from: ReturnType<typeof pagesOf>, url = LABEL) => {
  const list = await readWholeList(url, undefined, from);
  const tracks =
    ("tracks" in list.metadata ? list.metadata.tracks : undefined) ?? [];
  return {
    ...list,
    names: tracks.map((track) => ("name" in track ? track.name : "")),
    tracks,
  };
};

describe("a whole list", () => {
  test("has all its pages, each track known by its page", async () => {
    const from = pagesOf(
      {
        [LABEL]: { items: [song("one")], nextCursor: "#2" },
        [`${LABEL}#2`]: {
          items: [song("two"), song("locked", { streamable: false })],
        },
      },
      { artist: "Kode9" }
    );
    const { isPartial, metadata, streamUrl, tracks } = await read(from);
    expect(isPartial).toBe(false);
    expect(streamUrl).toBe(`page:${LABEL}track/one`);
    expect(metadata).toMatchObject({
      artist: "Kode9",
      duration: 120,
      itemType: "artist",
      name: "Hyperdub",
      platform: "bandcamp",
      trackCount: 2,
      url: LABEL,
    });
    expect(tracks[1]).toEqual({
      artist: "Burial",
      duration: 60,
      name: "two",
      streamUrl: `page:${LABEL}track/two`,
      url: `${LABEL}track/two`,
    });
  });

  test("opens the lists in it five at a time, each in its place and to its end", async () => {
    const names = ["a", "b", "c", "d", "e", "f"];
    const from = pagesOf({
      [LABEL]: { items: [song("first"), ...names.map(album), song("last")] },
      ...Object.fromEntries(
        names.map((name) => [albumUrl(name), { items: songs(name, 1) }])
      ),
      [albumUrl("b")]: { items: songs("b", 2), nextCursor: "#2" },
      [`${albumUrl("b")}#2`]: { items: [song("b2")] },
    });
    const list = await read(from);
    expect(list.names.join(" ")).toBe("first a0 b0 b1 b2 c0 d0 e0 f0 last");
    expect(list.isPartial).toBe(false);
    expect(from.readLists.mock.calls.map(([urls]) => urls.length)).toEqual([
      4, 2,
    ]);
  });

  test("ends at 500, and asks for no more than that takes", async () => {
    const names = Array.from({ length: 40 }, (_, at) => `album${at}-`);
    const from = pagesOf({
      [LABEL]: { items: names.map(album) },
      ...Object.fromEntries(
        names.map((name) => [albumUrl(name), { items: songs(name, 61) }])
      ),
    });
    const { isPartial, tracks } = await read(from);
    expect(tracks).toHaveLength(500);
    expect(isPartial).toBe(false);
    expect(from.readLists).toHaveBeenCalledTimes(2);
  });

  test("ends where its pages go round in a circle", async () => {
    const from = pagesOf({
      [LABEL]: { items: [song("one")], nextCursor: "#2" },
      [`${LABEL}#2`]: { items: [], nextCursor: "#2" },
    });
    const list = await read(from);
    expect(list.names).toEqual(["one"]);
  });
});

describe("a list that can't be read in full", () => {
  test("says so when a list in it is lost, and has the rest", async () => {
    const from = pagesOf({
      [LABEL]: { items: [album("lost"), album("a")] },
      [albumUrl("a")]: { items: songs("a", 2) },
    });
    const { isPartial, names } = await read(from);
    expect(names).toEqual(["a0", "a1"]);
    expect(isPartial).toBe(true);
  });

  test("says so when a whole step fails, or a later page", async () => {
    const step = pagesOf({ [LABEL]: { items: [song("one"), album("a")] } });
    step.readLists.mockRejectedValue(new Error("Not now."));
    expect(await read(step)).toMatchObject({ isPartial: true, names: ["one"] });

    const page = pagesOf({
      [LABEL]: { items: [song("one")], nextCursor: "2" },
    });
    expect(await read(page)).toMatchObject({ isPartial: true, names: ["one"] });
  });

  test("fails when there is nothing of it, and says which it is", async () => {
    await expect(read(pagesOf({}))).rejects.toThrow("Not now.");
    await expect(read(pagesOf({ [LABEL]: { items: [] } }))).rejects.toThrow(
      "There's nothing to play in it."
    );
    await expect(
      read(pagesOf({ [LABEL]: { items: [album("lost")] } }))
    ).rejects.toThrow("Couldn't open it. Try again in a bit.");
  });

  test("stops at once when nobody waits for it any more", async () => {
    const from = pagesOf({
      [LABEL]: { items: [album("a"), ...songs("s", 5), album("b")] },
    });
    const controller = new AbortController();
    from.readLists.mockImplementation(() => {
      controller.abort();
      return Promise.reject(abortReason(controller.signal));
    });
    await expect(
      readWholeList(LABEL, controller.signal, from)
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(from.readLists).toHaveBeenCalledTimes(1);
  });
});

test.each([
  ["https://c418.bandcamp.com/album/alpha", "album", "bandcamp", "album"],
  ["https://bandcamp.com/avoid", "collection", "bandcamp", "collection"],
  ["https://soundcloud.com/a/sets/b", "playlist", "soundcloud", "playlist"],
  ["https://soundcloud.com/a", "user", "soundcloud", "user"],
  [
    "https://www.mixcloud.com/a/playlists/b/",
    "playlist",
    "mixcloud",
    "playlist",
  ],
  ["https://www.mixcloud.com/dholbach/", "user", "mixcloud", "user"],
  ["https://www.mixcloud.com/radioalhara/", "user", "radio-shows", "show"],
  ["https://radioblackout.org/shows/arsider/", "show", "radio-shows", "show"],
] as const)(
  "%s, a %s, is a deck's %s %s",
  async (url, type, platform, itemType) => {
    const from = pagesOf({ [url]: { items: [song("one")] } }, { type });
    const { metadata } = await read(from, url);
    expect(metadata).toMatchObject({ itemType, platform });
  }
);

test("a YouTube playlist has its videos by their ids", async () => {
  const video = song("one", {
    platform: "youtube",
    type: "video",
    url: "https://www.youtube.com/watch?v=video000001",
  });
  const from = pagesOf(
    { [YOUTUBE]: { items: [video] } },
    { title: "Lofi", type: "playlist" }
  );
  const { metadata, streamUrl } = await read(from, YOUTUBE);
  expect(streamUrl).toBe("yt:video000001");
  expect(metadata).toEqual({
    duration: 60,
    itemType: "playlist",
    name: "Lofi",
    platform: "youtube",
    playlistId: "PL1234567890ab",
    streamUrl: "yt:video000001",
    trackCount: 1,
    tracks: [
      {
        duration: 60,
        name: "one",
        streamUrl: "yt:video000001",
        videoId: "video000001",
      },
    ],
    url: YOUTUBE,
  });
});
