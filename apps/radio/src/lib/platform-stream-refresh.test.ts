import { describe, expect, mock, test } from "bun:test";

import { Effect } from "effect";

import type { Radio } from "@/lib/audio";

import { atTrack, getCurrentTrackIndex } from "./external-url/metadata-helpers";
import {
  askPlatform,
  PlatformUnreachableError,
  getRefreshRequest,
  lazyTrackRequest,
  radioOnTrack,
  renewalOf,
} from "./platform-stream-refresh";
import type { ResolvePlatformStream } from "./platform-stream-refresh";
import { queueOf } from "./player/track";

/** What the player goes on with by itself. */
const nextOf = (radio: Radio | null): Radio | null => {
  const { currentIndex, entries } = radio
    ? queueOf(radio)
    : { currentIndex: 0, entries: [] };
  return entries[currentIndex + 1]?.radio ?? null;
};

const youtube: Radio = {
  id: "yt-1",
  name: "A video",
  platformMetadata: {
    itemType: "video",
    platform: "youtube",
    url: "https://www.youtube.com/watch?v=abc",
    videoId: "abc",
  },
  streamUrl: "https://media.example/old.m4a",
};

const playlist: Radio = {
  id: "yt-list",
  name: "A playlist",
  platformMetadata: {
    itemType: "playlist",
    platform: "youtube",
    tracks: [
      {
        name: "One",
        streamUrl: "https://media.example/one.m4a",
        videoId: "one",
      },
      { name: "Two", streamUrl: "yt:two", videoId: "two" },
    ],
    url: "https://www.youtube.com/playlist?list=x",
  },
  streamUrl: "https://media.example/one.m4a",
};

const spotifyAlbum: Radio = {
  id: "sp-album",
  name: "Discovery",
  platformMetadata: {
    itemType: "album",
    platform: "spotify",
    spotifyId: "2noRn2Aes5aoNVsU6iWThc",
    tracks: [
      {
        artist: "Daft Punk",
        name: "One More Time",
        spotifyId: "0DiWol3AO6WpXZgp0goxAV",
        streamUrl: "https://media.example/one.webm",
        url: "https://open.spotify.com/track/0DiWol3AO6WpXZgp0goxAV",
        youtubeVideoId: "FGBhQbmPwH8",
      },
      {
        artist: "Daft Punk",
        name: "Aerodynamic",
        spotifyId: "1NeLwFETswx8Fzxl2AFl91",
        streamUrl: "spotify:track:1NeLwFETswx8Fzxl2AFl91",
        url: "https://open.spotify.com/track/1NeLwFETswx8Fzxl2AFl91",
      },
    ],
    url: "https://open.spotify.com/album/2noRn2Aes5aoNVsU6iWThc",
  },
  streamUrl: "https://media.example/one.webm",
};

describe("getRefreshRequest", () => {
  test("renews a YouTube video by its id and a SoundCloud track by its URL", () => {
    expect(getRefreshRequest(youtube)?.resolution).toEqual({
      platform: "youtube",
      radio: youtube,
      videoId: "abc",
    });
    const soundcloud: Radio = {
      name: "Set",
      platformMetadata: {
        itemType: "track",
        platform: "soundcloud",
        url: "https://soundcloud.com/a/b",
      },
      streamUrl: "https://media.example/sc.mp3",
    };
    expect(getRefreshRequest(soundcloud)?.resolution).toEqual({
      canonicalUrl: "https://soundcloud.com/a/b",
      platform: "soundcloud",
      radio: soundcloud,
    });
  });

  test("renews a Spotify track from its matched upload, a Mixcloud show by its URL", () => {
    expect(getRefreshRequest(spotifyAlbum)).toEqual({
      failureMessage: "Couldn't find it on YouTube any more. Load it again.",
      resolution: {
        platform: "youtube",
        radio: spotifyAlbum,
        videoId: "FGBhQbmPwH8",
      },
    });
    const mixcloud: Radio = {
      name: "Cryptkeeper",
      platformMetadata: {
        itemType: "show",
        platform: "mixcloud",
        url: "https://www.mixcloud.com/dholbach/cryptkeeper/",
      },
      streamUrl: "https://dl.mixcloud.stream/a.m4a?sig=x",
    };
    expect(getRefreshRequest(mixcloud)).toMatchObject({
      resolution: {
        canonicalUrl: "https://www.mixcloud.com/dholbach/cryptkeeper/",
        platform: "mixcloud",
      },
    });
  });

  test("matches a Spotify track again when it has no matched upload", () => {
    const track: Radio = {
      name: "Get Lucky",
      platformMetadata: {
        itemType: "track",
        platform: "spotify",
        spotifyId: "2Foc5Q5nqNiosCNqttzHof",
        url: "https://open.spotify.com/track/2Foc5Q5nqNiosCNqttzHof",
      },
      streamUrl: "https://media.example/lucky.webm",
    };
    expect(getRefreshRequest(track)?.resolution).toEqual({
      platform: "spotify",
      radio: track,
      spotifyId: "2Foc5Q5nqNiosCNqttzHof",
    });
  });

  test("a live station has nothing to renew", () => {
    expect(
      getRefreshRequest({ name: "KEXP", streamUrl: "https://kexp.example" })
    ).toBeNull();
  });
});

describe("renewalOf", () => {
  const renew = (resolveStream: ResolvePlatformStream) => {
    const renewal = renewalOf(youtube, resolveStream);
    if (!renewal) {
      throw new Error("a video renews");
    }
    return Effect.runPromise(renewal);
  };

  test("gives the radio at its platform's fresh address", async () => {
    const resolveStream = mock(() =>
      Promise.resolve({
        streamFormat: "progressive" as const,
        streamUrl: "https://media.example/new.m4a",
      })
    );
    expect(await renew(resolveStream)).toEqual({
      ...youtube,
      streamFormat: "progressive",
      streamUrl: "https://media.example/new.m4a",
    });
    expect(resolveStream).toHaveBeenCalledWith(
      expect.objectContaining({ videoId: "abc" })
    );
  });

  test("fails in the platform's words when there is none", async () => {
    const message = "YouTube doesn't give it out any more. Load it again.";
    await expect(renew(() => Promise.resolve(null))).rejects.toMatchObject({
      isUnanswered: false,
      message,
    });
    // RADIO-25: what every provider said stays with it for the report.
    const cause = new Error("Every configured YouTube provider failed");
    await expect(renew(() => Promise.reject(cause))).rejects.toMatchObject({
      cause,
      isUnanswered: false,
      message,
    });
    const away = new PlatformUnreachableError({ cause });
    await expect(renew(() => Promise.reject(away))).rejects.toMatchObject({
      cause: away,
      isUnanswered: true,
      message,
    });
  });

  test("leaves a live stream and a file to the address they have", () => {
    expect(
      renewalOf({ name: "KEXP", streamUrl: "https://kexp.example" })
    ).toBeUndefined();
  });
});

describe("radioOnTrack", () => {
  test("resolves a yt: track and keeps its URL on the track", async () => {
    const resolveStream = mock(() =>
      Promise.resolve({
        streamFormat: "progressive" as const,
        streamUrl: "https://media.example/two.m4a",
      })
    );
    const next = await radioOnTrack(playlist, "yt:two", resolveStream);
    expect(resolveStream).toHaveBeenCalledWith(
      expect.objectContaining({ videoId: "two" })
    );
    expect(next?.streamUrl).toBe("https://media.example/two.m4a");
    const tracks =
      next?.platformMetadata && "tracks" in next.platformMetadata
        ? next.platformMetadata.tracks
        : [];
    expect(tracks?.[1]?.streamUrl).toBe("https://media.example/two.m4a");
  });

  test("matches a spotify:track: track and keeps its match on the track", async () => {
    const resolveStream = mock(() =>
      Promise.resolve({
        streamFormat: "progressive" as const,
        streamUrl: "https://media.example/aero.webm",
        youtubeVideoId: "L93-7vRfxNs",
      })
    );
    const next = await radioOnTrack(
      spotifyAlbum,
      "spotify:track:1NeLwFETswx8Fzxl2AFl91",
      resolveStream
    );
    expect(resolveStream).toHaveBeenCalledWith({
      platform: "spotify",
      radio: spotifyAlbum,
      spotifyId: "1NeLwFETswx8Fzxl2AFl91",
    });
    expect(next?.streamUrl).toBe("https://media.example/aero.webm");
    expect(next).not.toHaveProperty("youtubeVideoId");
    const tracks =
      next?.platformMetadata?.platform === "spotify"
        ? next.platformMetadata.tracks
        : [];
    expect(tracks?.[1]).toMatchObject({
      streamUrl: "https://media.example/aero.webm",
      youtubeVideoId: "L93-7vRfxNs",
    });
    if (!next) {
      throw new Error("Expected the matched track");
    }
    expect(getRefreshRequest(next)?.resolution).toMatchObject({
      platform: "youtube",
      videoId: "L93-7vRfxNs",
    });
  });

  test("an unmatched spotify:track: track does not play", async () => {
    const next = await radioOnTrack(
      spotifyAlbum,
      "spotify:track:1NeLwFETswx8Fzxl2AFl91",
      mock(() => Promise.resolve(null))
    );
    expect(next).toBeNull();
  });

  test("a direct track plays as it is", async () => {
    const resolveStream = mock(() => Promise.resolve(null));
    const next = await radioOnTrack(
      playlist,
      "https://media.example/one.m4a",
      resolveStream
    );
    expect(resolveStream).not.toHaveBeenCalled();
    expect(next?.streamUrl).toBe("https://media.example/one.m4a");
  });
});

test("duplicate Spotify occurrences advance past the later occurrence", async () => {
  if (spotifyAlbum.platformMetadata?.platform !== "spotify") {
    throw new Error("fixture");
  }
  const [first, repeated] = spotifyAlbum.platformMetadata.tracks ?? [];
  if (!(first && repeated)) {
    throw new Error("Expected playlist fixture");
  }
  const radio: Radio = {
    ...spotifyAlbum,
    platformMetadata: {
      ...spotifyAlbum.platformMetadata,
      tracks: [
        first,
        repeated,
        { ...repeated },
        { ...first, streamUrl: "https://media.example/last.webm" },
      ],
    },
  };
  const resolveStream = mock(() =>
    Promise.resolve({
      streamFormat: "progressive" as const,
      streamUrl: "https://media.example/repeat.webm",
      youtubeVideoId: "repeat",
    })
  );
  const next = await radioOnTrack(radio, repeated.streamUrl, resolveStream);
  expect(nextOf(next)?.streamUrl).toBe(repeated.streamUrl);
  const nextTrack = nextOf(next);
  if (!(next && nextTrack)) {
    throw new Error("Expected next occurrence");
  }
  const later = await radioOnTrack(next, nextTrack.streamUrl, resolveStream);
  expect(nextOf(later)?.streamUrl).toBe("https://media.example/last.webm");
});

test("a later Spotify occurrence picked first goes on from there", async () => {
  if (spotifyAlbum.platformMetadata?.platform !== "spotify") {
    throw new Error("fixture");
  }
  const [first, repeated] = spotifyAlbum.platformMetadata.tracks ?? [];
  if (!(first && repeated)) {
    throw new Error("Expected playlist fixture");
  }
  const last = { ...first, streamUrl: "https://media.example/last.webm" };
  const radio: Radio = {
    ...spotifyAlbum,
    platformMetadata: {
      ...spotifyAlbum.platformMetadata,
      tracks: [first, repeated, first, { ...repeated }, last],
    },
  };
  const picked = await radioOnTrack(
    atTrack(radio, 3),
    repeated.streamUrl,
    mock(() =>
      Promise.resolve({
        streamFormat: "progressive" as const,
        streamUrl: "https://media.example/repeat.webm",
      })
    )
  );
  expect(nextOf(picked)?.streamUrl).toBe(last.streamUrl);
});

describe("a long list, whose tracks are known by their pages", () => {
  const page = (slug: string) => `https://radioblackout.org/podcast/${slug}/`;
  const track = (slug: string) => ({
    name: slug,
    streamUrl: `page:${page(slug)}`,
    url: page(slug),
  });
  const show: Radio = {
    id: "show",
    name: "ARSIDER",
    platformMetadata: {
      itemType: "show",
      platform: "radio-shows",
      tracks: [track("one"), track("two"), track("three")],
      url: "https://radioblackout.org/shows/arsider/",
    },
    streamUrl: `page:${page("one")}`,
  };
  /** Another address each time, as signed ones are. */
  const station = () => {
    let count = 0;
    return mock<ResolvePlatformStream>((input) => {
      count += 1;
      return Promise.resolve(
        "canonicalUrl" in input
          ? {
              streamFormat: "hls",
              streamUrl: `${input.canonicalUrl}${count}.m3u8`,
            }
          : null
      );
    });
  };

  test("asks for an episode by its own page, once it plays", async () => {
    const resolve = station();
    const playing = await radioOnTrack(
      atTrack(show, 1),
      `page:${page("two")}`,
      resolve
    );
    expect(resolve.mock.calls[0]?.[0]).toMatchObject({
      canonicalUrl: page("two"),
      platform: "radio-shows",
    });
    expect(playing).toMatchObject({
      platformMetadata: {
        tracks: [
          track("one"),
          {
            format: "hls",
            streamUrl: `${page("two")}1.m3u8`,
            url: page("two"),
          },
          track("three"),
        ],
      },
      streamFormat: "hls",
      streamUrl: `${page("two")}1.m3u8`,
    });
    expect(nextOf(playing)?.streamUrl).toBe(`page:${page("three")}`);
  });

  test("renews an expired episode, not the show, and still knows which it is", async () => {
    const resolve = station();
    const playing = await radioOnTrack(
      atTrack(show, 1),
      `page:${page("two")}`,
      resolve
    );
    if (!playing) {
      throw new Error("It should play");
    }
    let radio = playing;
    for (const time of [2, 3]) {
      const renewal = renewalOf(radio, resolve);
      if (!renewal) {
        throw new Error("It should renew");
      }
      // biome-ignore lint/performance/noAwaitInLoops: an hour later, and another
      radio = await Effect.runPromise(renewal);
      expect(radio.streamUrl).toBe(`${page("two")}${time}.m3u8`);
      expect(
        getCurrentTrackIndex(radio.platformMetadata, radio.streamUrl)
      ).toBe(1);
      expect(nextOf(radio)?.streamUrl).toBe(`page:${page("three")}`);
    }
  });

  test("a page that Radio doesn't load is no track", () => {
    expect(lazyTrackRequest("page:https://example.com/a")).toBeNull();
    expect(lazyTrackRequest("page:")).toBeNull();
  });

  test("a playlist's track is still that one after its address was renewed", async () => {
    const resolve = mock<ResolvePlatformStream>(() =>
      Promise.resolve({
        streamFormat: "progressive",
        streamUrl: "https://media.example/two-again.m4a",
      })
    );
    const playing = await radioOnTrack(atTrack(playlist, 1), "yt:two", () =>
      Promise.resolve({
        streamFormat: "progressive",
        streamUrl: "https://media.example/two.m4a",
      })
    );
    const renewal = playing && renewalOf(playing, resolve);
    if (!renewal) {
      throw new Error("It should renew");
    }
    const { platformMetadata, streamUrl } = await Effect.runPromise(renewal);
    expect(streamUrl).toBe("https://media.example/two-again.m4a");
    expect(getCurrentTrackIndex(platformMetadata, streamUrl)).toBe(1);
  });
});

test("a platform's client that doesn't load counts as no answer, so that the player tries again", async () => {
  await expect(
    askPlatform({ platform: "youtube", radio: youtube, videoId: "two" }, () =>
      Promise.reject(
        new TypeError("Failed to fetch dynamically imported module")
      )
    )
  ).rejects.toBeInstanceOf(PlatformUnreachableError);
});
