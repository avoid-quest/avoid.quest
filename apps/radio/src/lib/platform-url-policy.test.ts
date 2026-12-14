import { describe, expect, test } from "bun:test";

import {
  isSoundCloudCorsAllowedCdnHostname,
  isSpotifyPageUrl,
  validateBandcampCdnUrl,
  validateMixcloudStreamUrl,
  validateSoundCloudCdnUrl,
} from "./platform-url-policy";

describe("platform hosts", () => {
  test("a trailing-dot hostname is the same host, as Kit's parsers read it", () => {
    expect(isSpotifyPageUrl("https://open.spotify.com./")).toBe(true);
    expect(validateBandcampCdnUrl("https://t4.bcbits.com./stream/a").ok).toBe(
      true
    );
    expect(
      validateMixcloudStreamUrl("https://dl.mixcloud.stream./a.m4a").ok
    ).toBe(true);
    expect(
      validateSoundCloudCdnUrl("https://cf-hls-media.sndcdn.com./a.m3u8").ok
    ).toBe(true);
    expect(isSoundCloudCorsAllowedCdnHostname("cf-hls-media.sndcdn.com.")).toBe(
      true
    );
  });

  test("other hosts stay refused", () => {
    expect(isSpotifyPageUrl("https://spotify.com.example/")).toBe(false);
    expect(validateBandcampCdnUrl("https://bcbits.com./stream/a").ok).toBe(
      false
    );
    expect(
      validateMixcloudStreamUrl("https://dl.mixcloud.stream.example/a.m4a").ok
    ).toBe(false);
    expect(
      validateSoundCloudCdnUrl("https://sndcdn.com.example./a.m3u8").ok
    ).toBe(false);
    expect(isSoundCloudCorsAllowedCdnHostname("sndcdn.com.")).toBe(false);
  });
});
