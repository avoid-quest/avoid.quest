import { describe, expect, test } from "bun:test";

import { toSource } from "./media-input";
import { toPlaybackInput } from "./playback-input";

describe("toPlaybackInput", () => {
  test("live metadata takes precedence over source-node provenance", () => {
    const radio = {
      name: "Source",
      streamUrl: "https://radio.example/live.mp3",
    };
    expect(toPlaybackInput(radio).live).toBe(true);
    expect(toPlaybackInput(radio, "station").live).toBe(true);
    expect(toPlaybackInput(radio, "media").live).toBe(false);
    expect(
      toPlaybackInput(
        {
          ...radio,
          platformMetadata: {
            hls: false,
            itemType: "station",
            platform: "radio-browser",
            stationUuid: "station",
            url: radio.streamUrl,
          },
        },
        "media"
      ).live
    ).toBe(true);
    expect(
      toPlaybackInput(
        {
          ...radio,
          platformMetadata: {
            itemType: "track",
            platform: "soundcloud",
            url: "https://soundcloud.com/artist/track",
          },
        },
        "station"
      ).live
    ).toBe(false);
  });

  test("upgrades the retired Sygma Ogg mount to its current MP3 stream", () => {
    expect(
      toPlaybackInput({
        name: "Sygma Radio",
        streamUrl: "https://radio.syg.ma/audio.ogg",
      })
    ).toMatchObject({ src: "https://radio.syg.ma/audio.mp3" });
  });

  test("upgrades persisted Radio Alhara URLs to its first-party stream", () => {
    const currentMount = "https://stream.radioalhara.net/ra";
    for (const streamUrl of [
      "https://n03.radiojar.com/78cxy6wkxtzuv",
      "https://n03.radiojar.com/78cxy6wkxtzuv?source=radio",
      "https://N03.RadioJar.com/78cxy6wkxtzuv#legacy",
      "https://n03.radiojar.com:443/78cxy6wkxtzuv/",
    ]) {
      expect(
        toPlaybackInput({
          name: "Radio Alhara",
          streamUrl,
        })
      ).toMatchObject({
        format: "progressive",
        live: true,
        src: currentMount,
      });
    }
    expect(
      toPlaybackInput({
        name: "Lookalike",
        streamUrl: "https://example.com/78cxy6wkxtzuv",
      })
    ).toMatchObject({ src: "https://example.com/78cxy6wkxtzuv" });
    expect(
      toPlaybackInput({
        name: "Embedded path",
        streamUrl:
          "https://evil.example/https://n03.radiojar.com/78cxy6wkxtzuv",
      })
    ).toMatchObject({
      src: "https://evil.example/https://n03.radiojar.com/78cxy6wkxtzuv",
    });
    expect(
      toPlaybackInput({
        name: "Path sibling",
        streamUrl: "https://n03.radiojar.com/78cxy6wkxtzuv/extra",
      })
    ).toMatchObject({
      src: "https://n03.radiojar.com/78cxy6wkxtzuv/extra",
    });
  });

  test.each([
    "https://n03.radiojar.com:8443/78cxy6wkxtzuv",
    "http://n03.radiojar.com:8080/78cxy6wkxtzuv?source=radio",
    "https://radio.syg.ma:8443/audio.ogg",
    "https://stream-relay-geo.ntslive.net:8443/stream",
  ])("preserves a distinct stream origin (%s)", (streamUrl) => {
    expect(toPlaybackInput({ name: "Other origin", streamUrl })).toMatchObject({
      src: streamUrl,
    });
  });

  test("upgrades persisted NTS relay URLs to Web Audio compatible sources", () => {
    expect(
      toPlaybackInput({
        name: "NTS 1",
        streamUrl: "https://stream-relay-geo.ntslive.net/stream",
      })
    ).toMatchObject({ src: "https://streams.radiomast.io/nts1" });
    expect(
      toPlaybackInput({
        name: "NTS 2",
        streamUrl: "https://stream-relay-geo.ntslive.net/stream2",
      })
    ).toMatchObject({ src: "https://streams.radiomast.io/nts2" });
    expect(
      toPlaybackInput({
        name: "Lookalike",
        streamUrl:
          "https://example.com/https://stream-relay-geo.ntslive.net/stream",
      })
    ).toMatchObject({
      src: "https://example.com/https://stream-relay-geo.ntslive.net/stream",
    });
  });

  test("routes Radio BlackOut through its same-origin Web Audio stream", () => {
    for (const streamUrl of [
      "https://zeppelin.streampunk.cc/_stream/blackout.mp3",
      "https://s.streampunk.cc/blackout.mp3",
      "https://seep.eu.org/https://s.streampunk.cc/blackout.mp3",
      "https://proxy.cors.sh/https://s.streampunk.cc/blackout.mp3",
    ]) {
      expect(
        toPlaybackInput({
          name: "Radio BlackOut",
          streamUrl,
        })
      ).toMatchObject({ src: "/api/radio-blackout-stream" });
    }
    expect(
      toPlaybackInput({
        name: "Lookalike",
        streamUrl: "https://example.com/https://s.streampunk.cc/blackout.mp3",
      })
    ).toMatchObject({
      src: "https://example.com/https://s.streampunk.cc/blackout.mp3",
    });
  });

  test("uses the resolved URL as the only playback source", () => {
    expect(
      toPlaybackInput({
        id: "radio",
        name: "Radio",
        streamUrl: "https://radio.example/live",
      })
    ).toEqual({
      format: "progressive",
      live: true,
      src: "https://radio.example/live",
    });
  });

  test("preserves explicit HLS format", () => {
    expect(
      toPlaybackInput({
        id: "youtube",
        name: "YouTube",
        platformMetadata: {
          itemType: "video",
          name: "Track",
          platform: "youtube",
          url: "https://youtube.com/watch?v=abcdefghijk",
          videoId: "abcdefghijk",
        },
        streamFormat: "hls",
        streamUrl: "https://provider.example/audio",
      })
    ).toEqual({
      format: "hls",
      live: false,
      src: "https://provider.example/audio",
    });
  });

  test("allows native HLS only for curated or allowlisted sources", () => {
    expect(
      toPlaybackInput({
        name: "Same-origin HLS",
        streamFormat: "hls",
        streamUrl: "/audio/live.m3u8",
      })
    ).toMatchObject({ allowNativeHls: true });
    expect(
      toPlaybackInput({
        name: "SoundCloud HLS",
        platformMetadata: {
          itemType: "track",
          platform: "soundcloud",
          url: "https://soundcloud.com/artist/track",
        },
        streamFormat: "hls",
        streamUrl: "https://cf-hls-media.sndcdn.com/live.m3u8",
      })
    ).toMatchObject({ allowNativeHls: true });
    const mixcloud = {
      itemType: "show" as const,
      platform: "mixcloud" as const,
      url: "https://www.mixcloud.com/dholbach/cryptkeeper/",
    };
    expect(
      toPlaybackInput({
        name: "Mixcloud HLS",
        platformMetadata: mixcloud,
        streamFormat: "hls",
        streamUrl:
          "https://aod.mixcloud.stream/secure/hls/6/f/c/d/a.m4a/index.m3u8",
      })
    ).toMatchObject({ allowNativeHls: true });
    expect(
      toPlaybackInput({
        name: "Spoofed Mixcloud HLS",
        platformMetadata: mixcloud,
        streamFormat: "hls",
        streamUrl: "https://unknown.example/live.m3u8",
      })
    ).not.toHaveProperty("allowNativeHls");
    expect(
      toPlaybackInput({
        name: "Untrusted HLS",
        streamFormat: "hls",
        streamUrl: "https://unknown.example/live.m3u8",
      })
    ).not.toHaveProperty("allowNativeHls");
    expect(
      toPlaybackInput({
        name: "Spoofed SoundCloud HLS",
        platformMetadata: {
          itemType: "track",
          platform: "soundcloud",
          url: "https://soundcloud.com/artist/track",
        },
        streamFormat: "hls",
        streamUrl: "https://unknown.example/live.m3u8",
      })
    ).not.toHaveProperty("allowNativeHls");
    expect(
      toPlaybackInput({
        name: "Scheme-relative HLS",
        streamFormat: "hls",
        streamUrl: "//unknown.example/live.m3u8",
      })
    ).not.toHaveProperty("allowNativeHls");
    expect(
      toPlaybackInput({
        name: "Control-character HLS",
        streamFormat: "hls",
        streamUrl: "/\n/unknown.example/live.m3u8",
      })
    ).not.toHaveProperty("allowNativeHls");
  });

  test("tells the player what a picked file is", () => {
    const streamUrl = "blob:https://radio.example/song";
    const picked = {
      displayName: "Song",
      duration: 60,
      fileName: "song.webm",
      fileSize: 1024,
      itemType: "track" as const,
      mimeType: "audio/webm",
      objectUrl: streamUrl,
      platform: "local-file" as const,
      url: "" as const,
    };
    const radio = { name: "Song", platformMetadata: picked, streamUrl };
    expect(toSource(toPlaybackInput(radio))).toEqual({
      live: false,
      mimeType: "audio/webm",
      protocol: "progressive",
      url: streamUrl,
    });
  });
});
