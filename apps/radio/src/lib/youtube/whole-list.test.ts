import { expect, mock, test } from "bun:test";

import type { UnifiedSearchResult } from "@/lib/platform-types";

import type { YouTubeListPage } from "./client";
import { readWholeYouTubeList } from "./whole-list";

const LIST = "https://www.youtube.com/playlist?list=PL1234567890ab";
const id = (index: number) => `video${String(index).padStart(6, "0")}`;
const videos = (from: number, count: number): UnifiedSearchResult[] =>
  Array.from({ length: count }, (_, at) => ({
    artist: "",
    duration: 60,
    id: `youtube-${from + at}`,
    platform: "youtube",
    title: `Song ${from + at}`,
    type: "video",
    url: `https://www.youtube.com/watch?v=${id(from + at)}`,
  }));
const pages = (read: (cursor?: string) => YouTubeListPage) =>
  mock((_url: string, cursor?: string) =>
    Promise.resolve().then(() => read(cursor))
  );

test("a playlist loads with all its pages, each song asked for once it plays", async () => {
  const readPlaylist = pages((cursor) =>
    cursor
      ? { items: videos(2, 1) }
      : { artist: "Boy", items: videos(0, 2), nextCursor: "2", title: "Lofi" }
  );
  const { metadata, streamUrl } = await readWholeYouTubeList(
    { readPlaylist },
    LIST
  );
  expect(streamUrl).toBe(`yt:${id(0)}`);
  expect(metadata).toMatchObject({
    artist: "Boy",
    itemType: "playlist",
    name: "Lofi",
    playlistId: "PL1234567890ab",
    trackCount: 3,
  });
  expect(metadata.tracks?.[2]).toEqual({
    duration: 60,
    name: "Song 2",
    streamUrl: `yt:${id(2)}`,
    videoId: id(2),
  });
});

test("a later page that fails ends it there, and 500 are enough", async () => {
  const broken = pages((cursor) => {
    if (cursor) {
      throw new Error("Not now.");
    }
    return { items: videos(0, 2), nextCursor: "2" };
  });
  const short = await readWholeYouTubeList({ readPlaylist: broken }, LIST);
  expect(short.metadata.tracks).toHaveLength(2);

  const endless = pages((cursor = "0") => ({
    items: videos(Number(cursor), 200),
    nextCursor: String(Number(cursor) + 200),
  }));
  const long = await readWholeYouTubeList({ readPlaylist: endless }, LIST);
  expect(long.metadata.tracks).toHaveLength(500);
  expect(endless).toHaveBeenCalledTimes(3);
});

test("one that can't be read, or has nothing, fails", async () => {
  const refused = pages(() => {
    throw new Error("Not now.");
  });
  await expect(
    readWholeYouTubeList({ readPlaylist: refused }, LIST)
  ).rejects.toThrow("Not now.");
  await expect(
    readWholeYouTubeList({ readPlaylist: pages(() => ({ items: [] })) }, LIST)
  ).rejects.toThrow("no videos");
});
