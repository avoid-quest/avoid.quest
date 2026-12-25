import { describe, expect, mock, test } from "bun:test";

import { fromProblemError } from "@avoid.quest/error";

import type { Radio } from "@/lib/audio";
import {
  YouTubeProviderAggregateError,
  YouTubeProviderError,
} from "@/lib/youtube";
import type { YouTubeClient, YouTubeProviderErrorCode } from "@/lib/youtube";

import { resolveDjPlatformStreamUrl } from "./dj-platform-stream-port";
import { PlatformUnreachableError } from "./platform-stream-refresh";

const radio: Radio = {
  enabled: true,
  id: "youtube-test",
  name: "YouTube test",
  streamUrl: "yt:abcdefghijk",
};

function youtubeClient(
  resolveStream: YouTubeClient["resolveStream"],
  search: YouTubeClient["search"] = mock(() =>
    Promise.reject(new Error("unused"))
  )
): YouTubeClient {
  return {
    providers: [],
    readPlaylist: mock(() => Promise.reject(new Error("unused"))),
    resolveItem: mock(() => Promise.reject(new Error("unused"))),
    resolveStream,
    search,
  };
}

const spotifyPlaylist: Radio = {
  name: "Spring 24",
  platformMetadata: {
    itemType: "playlist",
    platform: "spotify",
    spotifyId: "432nsnOM9L55tkiOFnHbI2",
    tracks: [
      {
        artist: "Leonard Cohen",
        duration: 285,
        name: "You Want It Darker",
        spotifyId: "5eXyjGDzy8wrEn1pzu13uM",
        streamUrl: "spotify:track:5eXyjGDzy8wrEn1pzu13uM",
        url: "https://open.spotify.com/track/5eXyjGDzy8wrEn1pzu13uM",
      },
    ],
    url: "https://open.spotify.com/playlist/432nsnOM9L55tkiOFnHbI2",
  },
  streamUrl: "https://media.example/first.webm",
};

describe("DJ platform stream port", () => {
  test("resolves lazy YouTube IDs through the browser client", async () => {
    const resolveStream = mock(() =>
      Promise.resolve("https://media.example/audio.webm")
    );

    await expect(
      resolveDjPlatformStreamUrl(
        {
          platform: "youtube",
          radio,
          reason: "initial-load",
          videoId: "abcdefghijk",
        },
        { getYouTubeClient: () => youtubeClient(resolveStream) }
      )
    ).resolves.toEqual({
      streamFormat: "progressive",
      streamUrl: "https://media.example/audio.webm",
    });
    expect(resolveStream).toHaveBeenCalledWith("abcdefghijk", undefined);
  });

  test("preserves YouTube failures for the owning caller to report", async () => {
    const input = {
      platform: "youtube" as const,
      radio,
      reason: "stream-refresh" as const,
      videoId: "abcdefghijk",
    };

    const clientFailure = new Error("YouTube client unavailable");
    const providerFailure = new Error("Provider failed");
    await expect(
      resolveDjPlatformStreamUrl(input, {
        getYouTubeClient: () => {
          throw clientFailure;
        },
      })
    ).rejects.toBe(clientFailure);
    await expect(
      resolveDjPlatformStreamUrl(input, {
        getYouTubeClient: () =>
          youtubeClient(() => Promise.reject(providerFailure)),
      })
    ).rejects.toBe(providerFailure);
  });

  test("matches a lazy Spotify track on YouTube and reports the upload", async () => {
    const search = mock(() =>
      Promise.resolve([
        {
          author: "Leonard Cohen",
          duration: 285,
          title: "You Want It Darker",
          videoId: "f7j4s2FURH8",
        },
      ])
    );
    const resolveStream = mock((videoId: string) =>
      Promise.resolve(`https://media.example/${videoId}.webm`)
    );

    await expect(
      resolveDjPlatformStreamUrl(
        {
          platform: "spotify",
          radio: spotifyPlaylist,
          reason: "playlist-next",
          spotifyId: "5eXyjGDzy8wrEn1pzu13uM",
        },
        { getYouTubeClient: () => youtubeClient(resolveStream, search) }
      )
    ).resolves.toEqual({
      streamFormat: "progressive",
      streamUrl: "https://media.example/f7j4s2FURH8.webm",
      youtubeVideoId: "f7j4s2FURH8",
    });
    expect(search).toHaveBeenCalledWith(
      "Leonard Cohen You Want It Darker",
      "songs",
      expect.any(AbortSignal)
    );
  });

  test("fails a Spotify track closed when nothing matches or it is not listed", async () => {
    const input = {
      platform: "spotify" as const,
      radio: spotifyPlaylist,
      reason: "playlist-next" as const,
      spotifyId: "5eXyjGDzy8wrEn1pzu13uM",
    };
    const resolveStream = mock(() => Promise.resolve("unused"));
    const client = youtubeClient(resolveStream, () => Promise.resolve([]));
    await expect(
      resolveDjPlatformStreamUrl(input, { getYouTubeClient: () => client })
    ).resolves.toBeNull();
    await expect(
      resolveDjPlatformStreamUrl(
        { ...input, spotifyId: "0000000000000000000000" },
        { getYouTubeClient: () => client }
      )
    ).resolves.toBeNull();
    expect(resolveStream).not.toHaveBeenCalled();
  });

  test("delegates canonical Mixcloud refreshes through the platform seam", async () => {
    const canonicalUrl = "https://www.mixcloud.com/dholbach/cryptkeeper/";
    const streamUrl = "https://aod.mixcloud.stream/secure/hls/a.m4a/index.m3u8";
    const resolvePlatformItem = mock(() =>
      Promise.resolve({
        format: "hls" as const,
        metadata: {
          itemType: "show" as const,
          platform: "mixcloud" as const,
          url: canonicalUrl,
        },
        streamUrl,
      })
    );
    await expect(
      resolveDjPlatformStreamUrl(
        {
          canonicalUrl,
          platform: "mixcloud",
          radio: { name: "Cryptkeeper", streamUrl },
          reason: "stream-refresh",
        },
        { resolvePlatformItem }
      )
    ).resolves.toEqual({ streamFormat: "hls", streamUrl });
    expect(resolvePlatformItem).toHaveBeenCalledWith(canonicalUrl, undefined);
  });

  test("delegates canonical SoundCloud refreshes through the platform seam", async () => {
    const input = {
      canonicalUrl: "https://soundcloud.com/artist/canonical-track",
      platform: "soundcloud" as const,
      radio: {
        enabled: true,
        id: "soundcloud-test",
        name: "SoundCloud test",
        streamUrl: "https://soundcloud-media.example/expired.mp3",
      },
      reason: "stream-refresh" as const,
    };
    const resolvePlatformItem = mock(() =>
      Promise.resolve({
        format: "progressive" as const,
        metadata: {
          itemType: "track" as const,
          platform: "soundcloud" as const,
          url: input.canonicalUrl,
        },
        streamUrl: "https://soundcloud-media.example/fresh.mp3",
      })
    );

    await expect(
      resolveDjPlatformStreamUrl(input, { resolvePlatformItem })
    ).resolves.toEqual({
      streamFormat: "progressive",
      streamUrl: "https://soundcloud-media.example/fresh.mp3",
    });
    expect(resolvePlatformItem).toHaveBeenCalledWith(
      input.canonicalUrl,
      undefined
    );
  });

  test("delegates canonical Bandcamp refreshes through the same platform seam", async () => {
    const input = {
      canonicalUrl: "https://artist.bandcamp.com/track/canonical-track",
      platform: "bandcamp" as const,
      radio: {
        enabled: true,
        id: "bandcamp-test",
        name: "Bandcamp test",
        streamUrl: "https://bandcamp-media.example/expired.mp3",
      },
      reason: "stream-refresh" as const,
    };
    const resolvePlatformItem = mock(() =>
      Promise.resolve({
        format: "progressive" as const,
        metadata: {
          itemType: "track" as const,
          platform: "bandcamp" as const,
          url: input.canonicalUrl,
        },
        streamUrl: "https://bandcamp-media.example/fresh.mp3",
      })
    );

    await expect(
      resolveDjPlatformStreamUrl(input, { resolvePlatformItem })
    ).resolves.toEqual({
      streamFormat: "progressive",
      streamUrl: "https://bandcamp-media.example/fresh.mp3",
    });
    expect(resolvePlatformItem).toHaveBeenCalledWith(
      input.canonicalUrl,
      undefined
    );
  });

  test("tells a platform that can't be reached from one that says no", async () => {
    const ask = (
      codes: YouTubeProviderErrorCode[],
      reason: "initial-load" | "stream-refresh" = "stream-refresh"
    ) => {
      const failure = new YouTubeProviderAggregateError(
        codes.map(
          (code, index) =>
            new YouTubeProviderError(code, {
              code,
              kind: "piped",
              providerId: `provider-${index}`,
            })
        )
      );
      const resolution = resolveDjPlatformStreamUrl(
        {
          platform: "youtube",
          radio,
          reason,
          videoId: "abcdefghijk",
        },
        { getYouTubeClient: () => youtubeClient(() => Promise.reject(failure)) }
      );
      return { failure, resolution };
    };
    const away = ask(["network-or-cors", "network-or-cors"]);
    await expect(away.resolution).rejects.toBeInstanceOf(
      PlatformUnreachableError
    );
    await expect(away.resolution).rejects.toMatchObject({
      cause: away.failure,
    });
    const gone = ask(["network-or-cors", "not-found"]);
    await expect(gone.resolution).rejects.toBe(gone.failure);
    const slow = ask(["network-or-cors", "timeout"]);
    await expect(slow.resolution).rejects.toBe(slow.failure);
    // Nothing plays yet, so there is nothing to go on with.
    const first = ask(["network-or-cors"], "initial-load");
    await expect(first.resolution).rejects.toBe(first.failure);

    await expect(
      resolveDjPlatformStreamUrl(
        {
          canonicalUrl: "https://soundcloud.com/artist/canonical-track",
          platform: "soundcloud",
          radio,
          reason: "stream-refresh",
        },
        {
          resolvePlatformItem: () =>
            Promise.reject(new TypeError("Failed to fetch")),
        }
      )
    ).rejects.toBeInstanceOf(PlatformUnreachableError);
  });

  test("a platform that Radio's server can't reach may still have the track, one that says no hasn't", async () => {
    const ask = (category: "dependency" | "network") =>
      resolveDjPlatformStreamUrl(
        {
          canonicalUrl: "https://soundcloud.com/artist/track",
          platform: "soundcloud",
          radio: { name: "Track", streamUrl: "https://media.example/old.mp3" },
          reason: "stream-refresh",
        },
        {
          resolvePlatformItem: () =>
            Promise.reject(
              fromProblemError({
                category,
                code: "SOUNDCLOUD_ITEM_LOAD_FAILED",
                message: "HTTP request failed",
                requestId: "request",
                status: 502,
              })
            ),
        }
      );
    await expect(ask("network")).rejects.toBeInstanceOf(
      PlatformUnreachableError
    );
    expect(await ask("dependency")).toBeNull();
  });

  test("fails canonical refresh closed when platform resolution fails", async () => {
    await expect(
      resolveDjPlatformStreamUrl(
        {
          canonicalUrl: "https://soundcloud.com/artist/canonical-track",
          platform: "soundcloud",
          radio: {
            enabled: true,
            id: "soundcloud-test",
            name: "SoundCloud test",
            streamUrl: "https://soundcloud-media.example/expired.mp3",
          },
          reason: "stream-refresh",
        },
        {
          resolvePlatformItem: () =>
            Promise.reject(new Error("resolver unavailable")),
        }
      )
    ).resolves.toBeNull();
  });

  describe("a set saved with its songs' addresses, which expired", () => {
    const SET = "https://soundcloud.com/artist/sets/one";
    const saved = (name: string): Radio => ({
      id: "soundcloud-set",
      name: "A set",
      platformMetadata: {
        itemType: "playlist",
        platform: "soundcloud",
        tracks: [
          { name: "First", streamUrl: "https://media.example/first.mp3" },
          { name, streamUrl: "https://media.example/second.mp3" },
        ],
        url: SET,
      },
      streamUrl: "https://media.example/second.mp3",
    });
    const pageOf = (name: string) => `https://soundcloud.com/artist/${name}`;
    const refresh = async (deck: Radio, names: string[]) => {
      const tracks = names.map((name, index) => {
        // A second song of that name has a page of its own.
        const url = pageOf(names.indexOf(name) < index ? `${name}-2` : name);
        return { name, streamUrl: `page:${url}`, url };
      });
      const resolve = mock((url: string) =>
        Promise.resolve({
          format: "hls" as const,
          metadata: {
            itemType: "track" as const,
            platform: "soundcloud" as const,
            url,
          },
          streamUrl: "https://media.example/fresh",
        })
      );
      const resolution = await resolveDjPlatformStreamUrl(
        {
          canonicalUrl: SET,
          platform: "soundcloud",
          radio: deck,
          reason: "stream-refresh",
        },
        {
          readWholeList: () =>
            Promise.resolve({
              isPartial: false,
              metadata: {
                itemType: "playlist",
                platform: "soundcloud",
                tracks,
                url: SET,
              },
              streamUrl: tracks[0]?.streamUrl ?? "",
            }),
          resolvePlatformItem: resolve,
        }
      );
      return { asked: resolve.mock.calls.map(([url]) => url), resolution };
    };

    test("asks for the page of the song that plays, also when others came or went", async () => {
      const { asked, resolution } = await refresh(saved("Second"), [
        "New",
        "First",
        "Second",
      ]);
      expect(asked).toEqual([pageOf("Second")]);
      expect(resolution).toEqual({
        streamFormat: "hls",
        streamUrl: "https://media.example/fresh",
      });
    });

    test("tells two songs of one name apart by their place", async () => {
      const { asked } = await refresh(saved("First"), ["First", "First"]);
      expect(asked).toEqual([pageOf("First-2")]);
    });

    test("goes by its place when the song has another name now", async () => {
      const { asked } = await refresh(saved("Secnod"), ["First", "Second"]);
      expect(asked).toEqual([pageOf("Second")]);
    });

    test("has no address for a song that is gone", async () => {
      const { asked, resolution } = await refresh(saved("Second"), ["First"]);
      expect(asked).toEqual([]);
      expect(resolution).toBeNull();
    });
  });

  test("carries the resolved format for an extensionless stream without mutating input", async () => {
    const platformMetadata = {
      itemType: "track" as const,
      platform: "soundcloud" as const,
      url: "https://soundcloud.com/artist/live",
    };
    const inputRadio: Radio = {
      id: "soundcloud-live",
      name: "SoundCloud live",
      platformMetadata,
      streamFormat: "progressive",
      streamUrl: "https://media.example/expired.mp3",
    };

    await expect(
      resolveDjPlatformStreamUrl(
        {
          canonicalUrl: "https://soundcloud.com/artist/live",
          platform: "soundcloud",
          radio: inputRadio,
          reason: "stream-refresh",
        },
        {
          resolvePlatformItem: mock(() =>
            Promise.resolve({
              format: "hls" as const,
              metadata: platformMetadata,
              streamUrl: "https://media.example/extensionless",
            })
          ),
        }
      )
    ).resolves.toEqual({
      streamFormat: "hls",
      streamUrl: "https://media.example/extensionless",
    });
    expect(inputRadio.streamFormat).toBe("progressive");
    expect(inputRadio.streamUrl).toBe("https://media.example/expired.mp3");
  });
});

test("deck stream resolution passes cancellation to the YouTube client", async () => {
  const controller = new AbortController();
  const resolveStream = mock(() =>
    Promise.resolve("https://audio.example/video.mp3")
  );
  const client = youtubeClient(resolveStream);
  await resolveDjPlatformStreamUrl(
    {
      platform: "youtube",
      radio: { name: "Video", streamUrl: "yt:video" },
      reason: "initial-load",
      signal: controller.signal,
      videoId: "video",
    },
    { getYouTubeClient: () => client }
  );
  expect(resolveStream).toHaveBeenCalledWith("video", controller.signal);
});

test("canonical platform renewal passes its cancellation signal to resolution", async () => {
  const controller = new AbortController();
  const resolvePlatformItem = mock(() =>
    Promise.resolve({
      metadata: {
        itemType: "track" as const,
        name: "Track",
        platform: "soundcloud" as const,
        url: "https://soundcloud.com/artist/track",
      },
      streamUrl: "https://audio.example/track.mp3",
    })
  );
  await resolveDjPlatformStreamUrl(
    {
      canonicalUrl: "https://soundcloud.com/artist/track",
      platform: "soundcloud",
      radio: { name: "Track", streamUrl: "https://audio.example/old.mp3" },
      reason: "stream-refresh",
      signal: controller.signal,
    },
    { resolvePlatformItem }
  );
  expect(resolvePlatformItem).toHaveBeenCalledWith(
    "https://soundcloud.com/artist/track",
    controller.signal
  );
});
