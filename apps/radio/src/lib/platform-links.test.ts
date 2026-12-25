import { describe, expect, mock, test } from "bun:test";

import { radios } from "@/lib/const";
import {
  detectPlayablePlatformFromUrl,
  isListLink,
  MIXCLOUD_UNSUPPORTED_LINK_MESSAGE,
  pastedLink,
  SPOTIFY_UNSUPPORTED_LINK_MESSAGE,
} from "@/lib/platform-url-policy";

import { createPlatformItemLoader } from "./platform-item-loader";

const unexpected = () => Promise.reject(new Error("Unexpected provider call"));

describe("links to stations' own pages", () => {
  test.each([
    "https://radioblackout.org/podcast/arsider-maranzato/",
    "https://radioblackout.org/shows/arsider",
    "https://www.nts.live/shows/test/episodes/2026-10-01",
    "https://lyl.live/episode/ghettology-2",
    "https://radio.syg.ma/shows/hypersigil",
    "https://www.cashmereradio.com/shows/",
    // One station keeps its shows on Mixcloud.
    "https://www.mixcloud.com/RadioAlhara/ambient-bethlehem/",
  ])("%s has past shows", (url) =>
    expect(detectPlayablePlatformFromUrl(url)).toBe("radio-shows")
  );

  test.each(radios)("leaves $name itself to the stations", (radio) => {
    for (const url of [radio.websiteUrl, radio.streamUrl]) {
      expect(detectPlayablePlatformFromUrl(url ?? "")).not.toBe("radio-shows");
    }
  });

  test.each([
    "https://nts.live.evil.example/shows/test",
    "javascript:alert(1)",
    "http://localhost/show",
  ])("rejects the unsafe or spoofed page %s", (url) =>
    expect(detectPlayablePlatformFromUrl(url)).toBeNull()
  );

  test("a recording by its own address is a file", () => {
    const recording = "https://radioblackout.org/episodes/show.mp3";
    expect(detectPlayablePlatformFromUrl(recording)).toBe("static-audio");
    expect(isListLink(recording)).toBe(false);
  });

  test("an episode loads through the server, not through a shared tab", async () => {
    const url = "https://www.nts.live/shows/test/episodes/2026-10-01";
    const resolvePlatformItem = mock(() =>
      Promise.resolve({
        metadata: {
          itemType: "episode" as const,
          name: "Test",
          platform: "radio-shows" as const,
          url,
        },
        streamUrl: "https://media.example/a.m3u8",
      })
    );
    const load = createPlatformItemLoader({
      getYouTubeClient: () => ({
        readPlaylist: unexpected,
        resolveItem: unexpected,
      }),
      resolvePlatformItem,
      resolveSpotifyItem: unexpected,
      resolveStaticAudio: unexpected,
    });
    expect(await load(url)).toMatchObject({
      radio: { name: "Test", platformMetadata: { platform: "radio-shows" } },
      success: true,
    });
    expect(resolvePlatformItem).toHaveBeenCalledTimes(1);
  });
});

describe("links to platforms", () => {
  test.each([
    ["https://open.spotify.com/track/2Foc5Q5nqNiosCNqttzHof", "spotify"],
    [
      "https://open.spotify.com/intl-de/album/2noRn2Aes5aoNVsU6iWThc?si=x",
      "spotify",
    ],
    ["https://open.spotify.com/playlist/432nsnOM9L55tkiOFnHbI2", "spotify"],
    ["https://spotify.link/h5TbcGLLkhb", "spotify"],
    ["https://www.mixcloud.com/dholbach/cryptkeeper/", "mixcloud"],
    ["https://m.mixcloud.com/NTSRadio/show/", "mixcloud"],
  ] as const)("plays %s as a platform track", (url, platform) => {
    expect(detectPlayablePlatformFromUrl(url)).toBe(platform);
  });

  test.each([
    ["https://radioblackout.org/shows/arsider", true],
    ["https://www.cashmereradio.com/shows/", true],
    ["https://radioblackout.org/podcast/arsider-maranzato/", false],
    ["https://bandcamp.com/avoid", true],
    ["https://bandcamp.com/avoid/wishlist", true],
    ["https://c418.bandcamp.com/album/minecraft-volume-alpha", true],
    ["https://c418.bandcamp.com/track/sweden", false],
    ["https://soundcloud.com/bubble_wrap/sets/imballata", true],
    ["https://soundcloud.com/bubble_wrap", true],
    ["https://soundcloud.com/bubble_wrap/mess", false],
    ["https://www.mixcloud.com/radioalhara/", true],
    ["https://www.mixcloud.com/dholbach/cryptkeeper/", false],
    ["https://open.spotify.com/album/2noRn2Aes5aoNVsU6iWThc", true],
    ["https://open.spotify.com/track/2Foc5Q5nqNiosCNqttzHof", false],
    ["https://www.youtube.com/playlist?list=PL1234567890ab", true],
    ["https://www.youtube.com/watch?v=dQw4w9WgXcQ", false],
    ["https://hkcr.live", false],
  ])("%s holds more than one: %s", (url, isList) =>
    expect(isListLink(url)).toBe(isList)
  );

  test.each([
    [
      "radioblackout.org/shows/arsider",
      "https://radioblackout.org/shows/arsider",
    ],
    [" https://stream.example/live ", "https://stream.example/live"],
    [
      "spotify:track:2Foc5Q5nqNiosCNqttzHof",
      "spotify:track:2Foc5Q5nqNiosCNqttzHof",
    ],
    ["arsider", null],
    ["nts", null],
    ["dj ale", null],
    ["", null],
  ])("%p is pasted as %p", (text, link) => expect(pastedLink(text)).toBe(link));

  test.each([
    [
      "https://open.spotify.com/episode/4rOoJ6Egrf8K2IrywzwOMk",
      SPOTIFY_UNSUPPORTED_LINK_MESSAGE,
    ],
    ["https://www.mixcloud.com/live/radio/", MIXCLOUD_UNSUPPORTED_LINK_MESSAGE],
  ])(
    "refuses %s, which doesn't play, in plain words and without asking the server",
    async (url, message) => {
      const load = createPlatformItemLoader({
        getYouTubeClient: () => ({
          readPlaylist: unexpected,
          resolveItem: unexpected,
        }),
        resolvePlatformItem: unexpected,
        resolveSpotifyItem: unexpected,
        resolveStaticAudio: unexpected,
      });
      expect(await load(url)).toMatchObject({
        code: "PLATFORM_UNSUPPORTED_URL",
        error: message,
        success: false,
      });
    }
  );
});
