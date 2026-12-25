import { describe, expect, mock, spyOn, test } from "bun:test";

import { AppError } from "@avoid.quest/error";
import { toast } from "sonner";

import { PLATFORM_ITEM_IS_LIST } from "@/lib/platform-types";
import type { SpotifyMetadata } from "@/lib/platform-types";
import {
  YouTubeProviderAggregateError,
  YouTubeProviderError,
} from "@/lib/youtube";
import type { YouTubeClient } from "@/lib/youtube";

import { resolveSpotifyItem as matchSpotifyItem } from "./platform-client";
import { createPlatformItemLoader } from "./platform-item-loader";

function youtubeClient(
  resolveItem: YouTubeClient["resolveItem"]
): YouTubeClient {
  return {
    providers: [],
    readPlaylist: mock(() => Promise.reject(new Error("unused"))),
    resolveItem,
    resolveStream: mock(() => Promise.reject(new Error("unused"))),
    search: mock(() => Promise.reject(new Error("unused"))),
  };
}

const unusedSpotify = () =>
  Promise.reject(new Error("Spotify must remain unused"));

describe("browser platform item loader", () => {
  test("resolves YouTube URLs in the browser without calling the app server", async () => {
    const resolvePlatformItem = mock(() => {
      throw new Error("Platform server must remain unused");
    });
    const load = createPlatformItemLoader({
      getYouTubeClient: () =>
        youtubeClient(
          mock(() =>
            Promise.resolve({
              metadata: {
                artist: "Browser Artist",
                itemType: "video" as const,
                name: "Browser Track",
                platform: "youtube" as const,
                url: "https://youtube.com/watch?v=abcdefghijk",
                videoId: "abcdefghijk",
              },
              streamUrl: "https://media.example/audio.webm",
              success: true as const,
            })
          )
        ),
      resolvePlatformItem,
      resolveSpotifyItem: unusedSpotify,
      resolveStaticAudio: mock(() =>
        Promise.reject(new Error("static audio must remain unused"))
      ),
    });

    await expect(
      load("https://youtube.com/watch?v=abcdefghijk")
    ).resolves.toMatchObject({
      radio: {
        name: "Browser Track",
        platformMetadata: { platform: "youtube", videoId: "abcdefghijk" },
        streamUrl: "https://media.example/audio.webm",
      },
      success: true,
    });
    expect(resolvePlatformItem).not.toHaveBeenCalled();
  });

  test("stops a YouTube video's requests with its load", async () => {
    const url = "https://youtube.com/watch?v=abcdefghijk";
    const resolveItem = mock(() => Promise.reject(new Error("stopped")));
    const load = createPlatformItemLoader({
      getYouTubeClient: () => youtubeClient(resolveItem),
      resolvePlatformItem: () => Promise.reject(new Error("unused")),
      resolveSpotifyItem: unusedSpotify,
      resolveStaticAudio: () => Promise.reject(new Error("unused")),
    });
    const { signal } = new AbortController();
    await expect(load(url, { signal })).resolves.toMatchObject({
      success: false,
    });
    expect(resolveItem).toHaveBeenCalledWith(url, signal);
  });

  test("returns an actionable failure when YouTube client initialization fails", async () => {
    const load = createPlatformItemLoader({
      getYouTubeClient: () => {
        throw new Error("No public YouTube provider is available");
      },
      resolvePlatformItem: mock(() => {
        throw new Error("Platform server must remain unused");
      }),
      resolveSpotifyItem: unusedSpotify,
      resolveStaticAudio: mock(() =>
        Promise.reject(new Error("static audio must remain unused"))
      ),
    });

    await expect(load("https://youtu.be/abcdefghijk")).resolves.toMatchObject({
      code: "YOUTUBE_CLIENT_RESOLUTION_FAILED",
      error: "YouTube doesn't give it out right now.",
      success: false,
    });
  });

  // RADIO-25: DJ pick keeps aggregate provider diagnostics for reporting/UI.
  test("keeps YouTube provider aggregate diagnostics on resolution failure", async () => {
    const aggregate = new YouTubeProviderAggregateError([
      new YouTubeProviderError("YouTube provider returned HTTP 500", {
        code: "http",
        kind: "piped",
        providerId: "piped-wireway",
        status: 500,
      }),
      new YouTubeProviderError(
        "YouTube provider is unavailable or blocked by CORS",
        {
          cause: new TypeError("Failed to fetch"),
          code: "network-or-cors",
          kind: "invidious",
          providerId: "invidious-omada",
        }
      ),
    ]);
    const load = createPlatformItemLoader({
      getYouTubeClient: () =>
        youtubeClient(mock(() => Promise.reject(aggregate))),
      resolvePlatformItem: mock(() => {
        throw new Error("Platform server must remain unused");
      }),
      resolveSpotifyItem: unusedSpotify,
      resolveStaticAudio: mock(() =>
        Promise.reject(new Error("static audio must remain unused"))
      ),
    });

    const result = await load("https://youtube.com/watch?v=abcdefghijk");
    expect(result).toMatchObject({
      cause: aggregate,
      code: "YOUTUBE_CLIENT_RESOLUTION_FAILED",
      error: "YouTube doesn't give it out right now.",
      success: false,
    });
    expect(result.success).toBe(false);
    if (result.success) {
      throw new Error("Expected YouTube resolution to fail");
    }
    expect(result.cause).toBe(aggregate);
    expect(
      (result.cause as YouTubeProviderAggregateError).errors.map(
        (entry) => entry.providerId
      )
    ).toEqual(["piped-wireway", "invidious-omada"]);
  });

  test.each([
    {
      metadata: {
        artist: "Bandcamp Artist",
        itemType: "track" as const,
        name: "Bandcamp Track",
        platform: "bandcamp" as const,
        url: "https://artist.bandcamp.com/track/example",
      },
      name: "Bandcamp Track",
      platform: "bandcamp" as const,
      url: "https://artist.bandcamp.com/track/example",
    },
    {
      metadata: {
        artist: "Cloud Artist",
        itemType: "track" as const,
        name: "Cloud Track",
        platform: "soundcloud" as const,
        url: "https://soundcloud.com/artist/track",
      },
      name: "Cloud Track",
      platform: "soundcloud" as const,
      url: "https://soundcloud.com/artist/track",
    },
    {
      metadata: {
        artist: "NTS Radio",
        itemType: "show" as const,
        name: "Mixcloud Show",
        platform: "mixcloud" as const,
        url: "https://www.mixcloud.com/NTSRadio/show/",
      },
      name: "Mixcloud Show",
      platform: "mixcloud" as const,
      url: "https://www.mixcloud.com/NTSRadio/show/",
    },
    {
      metadata: {
        channelId: "station-id",
        itemType: "channel" as const,
        name: "Garden Station",
        platform: "radiogarden" as const,
        url: "https://radio.garden/listen/station/station-id",
      },
      name: "Garden Station",
      platform: "radiogarden" as const,
      url: "https://radio.garden/listen/station/station-id",
    },
  ])("resolves $platform URLs through the platform server", async (fixture) => {
    const getYouTubeClient = mock(() => {
      throw new Error("YouTube client must remain unused");
    });
    const resolvePlatformItem = mock(() =>
      Promise.resolve({
        metadata: fixture.metadata,
        streamUrl: "https://media.example/track.mp3",
      })
    );
    const load = createPlatformItemLoader({
      getYouTubeClient,
      resolvePlatformItem,
      resolveSpotifyItem: unusedSpotify,
      resolveStaticAudio: mock(() =>
        Promise.reject(new Error("static audio must remain unused"))
      ),
    });

    const { signal } = new AbortController();
    await expect(load(fixture.url, { signal })).resolves.toMatchObject({
      radio: {
        name: fixture.name,
        streamUrl: "https://media.example/track.mp3",
      },
      success: true,
    });
    expect(getYouTubeClient).not.toHaveBeenCalled();
    expect(resolvePlatformItem).toHaveBeenCalledWith(fixture.url, signal);
  });

  test("resolves static audio in the browser without calling the app server", async () => {
    const resolvePlatformItem = mock(() => {
      throw new Error("static audio must not use the platform server");
    });
    const resolveStaticAudio = mock(() =>
      Promise.resolve({
        format: "progressive" as const,
        metadata: {
          displayName: "mix",
          duration: 0,
          fileName: "mix",
          fileSize: 0,
          isLocal: false,
          itemType: "track" as const,
          mimeType: "audio/ogg",
          platform: "static-audio" as const,
          streamUrl: "https://audio.example/mix.ogg",
          url: "https://audio.example/mix.ogg",
        },
        streamUrl: "https://audio.example/mix.ogg",
      })
    );
    const load = createPlatformItemLoader({
      getYouTubeClient: () => {
        throw new Error("YouTube client must remain unused");
      },
      resolvePlatformItem,
      resolveSpotifyItem: unusedSpotify,
      resolveStaticAudio,
    });

    await expect(load("https://audio.example/mix.ogg")).resolves.toMatchObject({
      radio: {
        name: "mix",
        platformMetadata: { platform: "static-audio" },
        streamFormat: "progressive",
        streamUrl: "https://audio.example/mix.ogg",
      },
      success: true,
    });
    expect(resolveStaticAudio).toHaveBeenCalledWith(
      "https://audio.example/mix.ogg"
    );
    expect(resolvePlatformItem).not.toHaveBeenCalled();
  });

  test("carries an extensionless HLS format into playback", async () => {
    const url = "https://soundcloud.com/artist/live-set";
    const load = createPlatformItemLoader({
      getYouTubeClient: () => {
        throw new Error("YouTube client must remain unused");
      },
      resolvePlatformItem: mock(() =>
        Promise.resolve({
          format: "hls" as const,
          metadata: {
            itemType: "track" as const,
            name: "Live set",
            platform: "soundcloud" as const,
            url,
          },
          streamUrl: "https://media.example/signed-stream",
        })
      ),
      resolveSpotifyItem: unusedSpotify,
      resolveStaticAudio: mock(() =>
        Promise.reject(new Error("static audio must remain unused"))
      ),
    });

    await expect(load(url)).resolves.toMatchObject({
      radio: {
        streamFormat: "hls",
        streamUrl: "https://media.example/signed-stream",
      },
      success: true,
    });
  });

  test("uses the selected nested-track format when the top-level format is omitted", async () => {
    const url = "https://soundcloud.com/artist/live-set";
    const streamUrl = "https://media.example/extensionless-live";
    const load = createPlatformItemLoader({
      getYouTubeClient: () => {
        throw new Error("YouTube client must remain unused");
      },
      resolvePlatformItem: mock(() =>
        Promise.resolve({
          metadata: {
            itemType: "playlist" as const,
            name: "Live set",
            platform: "soundcloud" as const,
            tracks: [
              {
                format: "hls" as const,
                name: "Live track",
                streamUrl,
              },
            ],
            url,
          },
          streamUrl,
        })
      ),
      resolveSpotifyItem: unusedSpotify,
      resolveStaticAudio: mock(() =>
        Promise.reject(new Error("static audio must remain unused"))
      ),
    });

    await expect(load(url)).resolves.toMatchObject({
      radio: { streamFormat: "hls", streamUrl },
      success: true,
    });
  });

  test("matches Spotify links in the browser after the server's metadata", async () => {
    const url = "https://open.spotify.com/track/2Foc5Q5nqNiosCNqttzHof";
    const resolveSpotifyItem = mock(() =>
      Promise.resolve({
        metadata: {
          artist: "Daft Punk",
          itemType: "track" as const,
          name: "Get Lucky",
          platform: "spotify" as const,
          spotifyId: "2Foc5Q5nqNiosCNqttzHof",
          url,
          youtubeVideoId: "Rgrt_8mXrK8",
        },
        streamUrl: "https://media.example/videoplayback?expire=1",
      })
    );
    const load = createPlatformItemLoader({
      getYouTubeClient: () => {
        throw new Error("YouTube links must remain unused");
      },
      resolvePlatformItem: mock(() => {
        throw new Error("Spotify must not use the platform resolver");
      }),
      resolveSpotifyItem,
      resolveStaticAudio: mock(() =>
        Promise.reject(new Error("static audio must remain unused"))
      ),
    });

    const pasted =
      "https://open.spotify.com/intl-de/track/2Foc5Q5nqNiosCNqttzHof?si=x";
    await expect(load(pasted)).resolves.toMatchObject({
      radio: {
        name: "Get Lucky",
        platformMetadata: {
          platform: "spotify",
          youtubeVideoId: "Rgrt_8mXrK8",
        },
        streamUrl: "https://media.example/videoplayback?expire=1",
      },
      success: true,
    });
    expect(resolveSpotifyItem).toHaveBeenCalledWith(pasted, {
      signal: undefined,
    });
  });

  test("stops matching a Spotify playlist once its load is aborted", async () => {
    const url = "https://open.spotify.com/playlist/432nsnOM9L55tkiOFnHbI2";
    const track = (spotifyId: string, name: string) => ({
      artist: "Rahill",
      duration: 160,
      name,
      spotifyId,
      streamUrl: `spotify:track:${spotifyId}`,
      url: `https://open.spotify.com/track/${spotifyId}`,
    });
    const metadata: SpotifyMetadata = {
      itemType: "playlist",
      platform: "spotify",
      spotifyId: "432nsnOM9L55tkiOFnHbI2",
      tracks: [
        track("4Z1olDl8aym5xZYZAat672", "Tell Me"),
        track("5eXyjGDzy8wrEn1pzu13uM", "Shake"),
        track("2Foc5Q5nqNiosCNqttzHof", "Swimming Pool"),
      ],
      url,
    };
    const controller = new AbortController();
    // The user cancels while the first track is being searched.
    const search = mock(() => {
      controller.abort();
      return Promise.resolve([]);
    });
    const load = createPlatformItemLoader({
      getYouTubeClient: () => {
        throw new Error("YouTube links must remain unused");
      },
      resolvePlatformItem: mock(() => {
        throw new Error("Spotify must not use the platform resolver");
      }),
      resolveSpotifyItem: (spotifyUrl, options) =>
        matchSpotifyItem(spotifyUrl, {
          ...options,
          loadMetadata: () => Promise.resolve(metadata),
          youtube: {
            resolveStream: () => Promise.reject(new Error("unused")),
            search,
          },
        }),
      resolveStaticAudio: mock(() =>
        Promise.reject(new Error("static audio must remain unused"))
      ),
    });

    await expect(
      load(url, { signal: controller.signal })
    ).resolves.toMatchObject({ success: false });
    expect(search).toHaveBeenCalledTimes(1);
  });
});

describe("a list", () => {
  const unused = () => Promise.reject(new Error("unused"));
  const listLoader = (
    isPartial: boolean,
    resolvePlatformItem: () => Promise<never> = unused
  ) => {
    const readWholeList = mock((url: string, _signal?: AbortSignal) =>
      Promise.resolve({
        isPartial,
        metadata: {
          itemType: "playlist" as const,
          name: "A set",
          platform: "soundcloud" as const,
          tracks: [{ name: "One", streamUrl: "page:https://a.example/1" }],
          url,
        },
        streamUrl: "page:https://a.example/1",
      })
    );
    const load = createPlatformItemLoader({
      getYouTubeClient: () => youtubeClient(unused),
      readWholeList,
      resolvePlatformItem,
      resolveSpotifyItem: unusedSpotify,
      resolveStaticAudio: unused,
    });
    return { load, readWholeList };
  };

  test.each([
    "https://c418.bandcamp.com/album/minecraft-volume-alpha",
    "https://soundcloud.com/bubble_wrap/sets/imballata",
    "https://radioblackout.org/shows/arsider",
    "https://www.youtube.com/playlist?list=PL1234567890ab",
  ])("%s is read step by step, and not by the server at once", async (url) => {
    const { load, readWholeList } = listLoader(false);
    const { signal } = new AbortController();
    expect(await load(url, { signal })).toMatchObject({
      radio: { streamUrl: "page:https://a.example/1" },
      success: true,
    });
    expect(readWholeList.mock.calls).toEqual([[url, signal]]);
  });

  test("behind a short link is read once the server says that it is one", async () => {
    const url = "https://on.soundcloud.com/abc123";
    const { load, readWholeList } = listLoader(false, () =>
      Promise.reject(
        new AppError({
          category: "validation",
          code: PLATFORM_ITEM_IS_LIST,
          safeMessage: "Reload Radio to load this one.",
        })
      )
    );
    expect(await load(url)).toMatchObject({ success: true });
    expect(readWholeList.mock.calls.map(([asked]) => asked)).toEqual([url]);
  });

  test("tells the listener when some of it is missing, and only then", async () => {
    const warn = spyOn(toast, "warning").mockReturnValue("");
    try {
      const url = "https://soundcloud.com/bubble_wrap/sets/imballata";
      await listLoader(false).load(url);
      expect(warn).not.toHaveBeenCalled();
      expect(await listLoader(true).load(url)).toMatchObject({ success: true });
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });
});
