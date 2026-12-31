import { expect, mock, test } from "bun:test";

import type { SpotifyYouTubeCandidate } from "@/lib/platform-types";

import {
  resolveSpotifyItemStream,
  resolveSpotifyTrackStream,
} from "./spotify-mirror";

const track = { artist: "Daft Punk", duration: 320, name: "One More Time" };
const upload = (videoId: string): SpotifyYouTubeCandidate => ({
  author: "Daft Punk",
  duration: 320,
  title: "One More Time",
  videoId,
});

test("plays another upload when the first one doesn't", async () => {
  const search = mock((_query: string, filter?: "songs" | "videos") =>
    Promise.resolve([upload(filter === "songs" ? "song1" : "video1")])
  );
  const resolveStream = mock((videoId: string) =>
    videoId === "video1"
      ? Promise.resolve("https://media.example/video1.webm")
      : Promise.reject(new Error("geo-blocked"))
  );
  expect(
    await resolveSpotifyTrackStream(track, {
      youtube: { resolveStream, search },
    })
  ).toEqual({
    streamUrl: "https://media.example/video1.webm",
    youtubeVideoId: "video1",
  });
  expect(search.mock.calls.map(([query, filter]) => [query, filter])).toEqual([
    ["Daft Punk One More Time", "songs"],
    ["Daft Punk One More Time", "videos"],
  ]);
});

const searchUploads = (_query: string, filter?: "songs" | "videos") =>
  Promise.resolve(
    (filter === "songs" ? ["song1", "song2", "song3"] : ["video1"]).map(upload)
  );

const resolveOnlyVideo = (videoId: string) =>
  videoId === "video1"
    ? Promise.resolve("https://media.example/video1.webm")
    : Promise.reject(new Error("geo-blocked"));

test("plays a video when none of the songs does", async () => {
  expect(
    await resolveSpotifyTrackStream(track, {
      youtube: { resolveStream: resolveOnlyVideo, search: searchUploads },
    })
  ).toMatchObject({ youtubeVideoId: "video1" });
});

test("doesn't play another length of the song", async () => {
  const resolveStream = mock(() => Promise.resolve("unused"));
  await expect(
    resolveSpotifyTrackStream(
      { ...track, duration: 236 },
      {
        youtube: {
          resolveStream,
          search: () => Promise.resolve([upload("song1")]),
        },
      }
    )
  ).rejects.toThrow("None of youtube");
  expect(resolveStream).not.toHaveBeenCalled();
});

test("says when YouTube can't be searched", async () => {
  await expect(
    resolveSpotifyTrackStream(track, {
      youtube: {
        resolveStream: () => Promise.resolve("unused"),
        search: () => Promise.reject(new Error("rate limited")),
      },
    })
  ).rejects.toThrow("rate limited");
});

test("looks for the first three tracks of an album at most", async () => {
  const search = mock((_query: string) => Promise.resolve([]));
  const tracks = Array.from({ length: 6 }, (_, index) => ({
    artist: "Daft Punk",
    duration: 200,
    name: `Track ${index + 1}`,
    spotifyId: `track${index + 1}`,
    streamUrl: `spotify:track:track${index + 1}`,
    url: `https://open.spotify.com/track/track${index + 1}`,
  }));
  const failure = await resolveSpotifyItemStream(
    {
      artist: "Daft Punk",
      itemType: "album",
      name: "Discovery",
      platform: "spotify",
      spotifyId: "album1",
      tracks,
      url: "https://open.spotify.com/album/album1",
    },
    {
      youtube: {
        resolveStream: () => Promise.reject(new Error("unused")),
        search,
      },
    }
  ).catch((error: unknown) => error);
  expect(failure).toMatchObject({
    message: "No playable track found in this Spotify album",
  });
  expect(new Set(search.mock.calls.map(([query]) => query)).size).toBe(3);
});
