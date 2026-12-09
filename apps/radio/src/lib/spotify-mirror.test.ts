import { describe, expect, mock, test } from "bun:test";

import {
  resolveSpotifyItemStream,
  resolveSpotifyTrackStream,
} from "./spotify-mirror";

describe("spotify-mirror", () => {
  const track = {
    artists: ["Daft Punk"],
    duration: 320,
    name: "One More Time",
  };

  test("falls back to video search when matched songs fail to stream", async () => {
    const search = mock((_query: string, filter?: "songs" | "videos") =>
      Promise.resolve(
        filter === "songs"
          ? [
              {
                author: "Daft Punk",
                duration: 320,
                title: "One More Time",
                videoId: "song1111111",
              },
            ]
          : [
              {
                author: "Daft Punk",
                duration: 320,
                title: "One More Time",
                videoId: "vid22222222",
              },
            ]
      )
    );
    const resolveStream = mock((videoId: string) =>
      videoId === "vid22222222"
        ? Promise.resolve("https://media.example/vid22222222.webm")
        : Promise.reject(new Error("geo-blocked"))
    );

    const result = await resolveSpotifyTrackStream(track, {
      youtube: { resolveStream, search },
    });

    expect(result).toMatchObject({
      match: { videoId: "vid22222222" },
      streamUrl: "https://media.example/vid22222222.webm",
      success: true,
    });
    expect(search).toHaveBeenCalledTimes(2);
  });

  test("reports a distinct error when matched uploads fail to stream and caps stream attempts to 2", async () => {
    const resolveStream = mock(() =>
      Promise.reject(new Error("proxy unavailable"))
    );
    const search = mock((_query: string, filter?: "songs" | "videos") =>
      Promise.resolve(
        filter === "songs"
          ? [
              {
                author: "Daft Punk",
                duration: 320,
                title: "One More Time",
                videoId: "song1111111",
              },
              {
                author: "Daft Punk",
                duration: 320,
                title: "One More Time",
                videoId: "song2222222",
              },
              {
                author: "Daft Punk",
                duration: 320,
                title: "One More Time",
                videoId: "song3333333",
              },
            ]
          : []
      )
    );

    const result = await resolveSpotifyTrackStream(track, {
      youtube: { resolveStream, search },
    });

    expect(result).toEqual({
      error: "Matched YouTube video could not be streamed: proxy unavailable",
      success: false,
    });
    expect(resolveStream).toHaveBeenCalledTimes(2);
  });

  test("surfaces YouTube search failures instead of reporting no match", async () => {
    const result = await resolveSpotifyTrackStream(track, {
      youtube: {
        resolveStream: mock(() => Promise.resolve("unused")),
        search: mock(() => Promise.reject(new Error("rate limited"))),
      },
    });

    expect(result).toEqual({
      error: "YouTube search failed: rate limited",
      success: false,
    });
  });

  test("caps collection first-track matching to 3 tracks by default", async () => {
    const search = mock(() => Promise.resolve([]));
    const tracks = Array.from({ length: 6 }, (_, index) => ({
      artist: "Daft Punk",
      duration: 200,
      name: `Track ${index + 1}`,
      spotifyId: `track${index + 1}`,
      streamUrl: `spotify:track:track${index + 1}`,
      url: `https://open.spotify.com/track/track${index + 1}`,
    }));

    const result = await resolveSpotifyItemStream(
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
          resolveStream: mock(() => Promise.reject(new Error("unused"))),
          search,
        },
      }
    );

    expect(result.success).toBe(false);
    // 3 tracks * 2 searches (songs + videos) = 6 calls.
    expect(search).toHaveBeenCalledTimes(6);
  });
});
