import { expect, spyOn, test } from "bun:test";

// biome-ignore lint/performance/noNamespaceImport: stands in for a chosen delay
import * as settingsStore from "@/lib/collections/settings";
import type { StaticAudioMetadata } from "@/lib/platform-types";

import { installBrowser } from "./fake-media-browser.js";
import { assertSupportedRadioGraph } from "./playback-source-factory.js";
import type { Radio } from "./types.js";

const safari = "AppleWebKit/605.1.15 Version/27.0 Safari/605.1.15";
const station: Radio = {
  name: "Radio",
  streamUrl: "https://radio.example/live.mp3",
};
const fileMetadata: StaticAudioMetadata = {
  displayName: "Track",
  duration: 180,
  fileName: "track.mp3",
  fileSize: 1024,
  isLocal: false,
  itemType: "track",
  mimeType: "audio/mpeg",
  platform: "static-audio",
  streamUrl: station.streamUrl,
  url: station.streamUrl,
};
const file: Radio = { ...station, platformMetadata: fileMetadata };
const picked = (mimeType: string): Radio => ({
  ...station,
  platformMetadata: { ...fileMetadata, isLocal: true, mimeType },
  streamUrl: "blob:https://radio.example/song",
});
// Provider metadata marks an HLS track whatever its URL says.
const playlist: Radio = {
  ...station,
  platformMetadata: {
    ...fileMetadata,
    tracks: [{ format: "hls", streamUrl: station.streamUrl, title: "Track" }],
  },
};

// A list from a server says no types.
const listed: Radio = {
  ...station,
  platformMetadata: {
    ...fileMetadata,
    tracks: [{ streamUrl: "https://radio.example/song.webm", title: "Track" }],
  },
  streamUrl: "https://radio.example/song.webm",
};

test.each([
  [safari, station, true],
  [
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 CriOS/139.0 Mobile/15E148",
    station,
    true,
  ],
  ["AppleWebKit/537.36 Chrome/139.0", station, false],
  ["Gecko/20100101 Firefox/140.0", station, false],
  [safari, { ...file, streamFormat: "hls" }, true],
  [
    safari,
    {
      ...station,
      platformMetadata: {
        itemType: "track",
        platform: "soundcloud",
        url: "https://soundcloud.com/artist/track",
      },
      streamFormat: "hls",
    },
    true,
  ],
  [
    safari,
    {
      ...station,
      platformMetadata: {
        itemType: "show",
        platform: "mixcloud",
        url: "https://www.mixcloud.com/artist/show/",
      },
      streamUrl: "https://aod.mixcloud.stream/show/index.m3u8",
    },
    true,
  ],
  [safari, { ...file, streamUrl: "https://radio.example/live.m3u8" }, true],
  [safari, playlist, true],
  [safari, file, false],
  [safari, picked("audio/webm"), true],
  [safari, picked("audio/mp4"), false],
  ["AppleWebKit/537.36 Chrome/139.0", picked("audio/webm"), false],
  [safari, listed, true],
] as const)("%s / %j blocked=%s", (userAgent, radio, blocked) => {
  const browser = installBrowser();
  Object.defineProperty(navigator, "userAgent", { value: userAgent });
  try {
    const assert = () => assertSupportedRadioGraph(radio);
    if (blocked) {
      expect(assert).toThrow(
        / Get a serious phone\.$| Use a serious browser\.$/
      );
    } else {
      expect(assert).not.toThrow();
    }
  } finally {
    browser.restore();
  }
});

test.each([
  [station, "media", false],
  [file, "station", false],
  [
    {
      ...station,
      platformMetadata: {
        itemType: "track",
        platform: "bandcamp",
        url: "https://artist.bandcamp.com/track/song",
      },
    },
    "station",
    false,
  ],
  [
    {
      ...station,
      platformMetadata: {
        hls: false,
        itemType: "station",
        platform: "radio-browser",
        stationUuid: "station",
        url: station.streamUrl,
      },
    },
    "media",
    true,
  ],
  [{ ...station, streamFormat: "hls" }, "media", true],
  [playlist, "media", true],
] as const)(
  "Safari honors known source provenance %j / %s blocked=%s",
  (radio, sourceKind, blocked) => {
    const browser = installBrowser();
    Object.defineProperty(navigator, "userAgent", { value: safari });
    try {
      const assert = () => assertSupportedRadioGraph(radio, sourceKind);
      if (blocked) {
        expect(assert).toThrow("Use a serious browser.");
      } else {
        expect(assert).not.toThrow();
      }
    } finally {
      browser.restore();
    }
  }
);

const iPhone =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/161.0 Mobile/15E148 Safari/604.1";
const iPad =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Safari/605.1.15";

test.each([
  [
    iPhone,
    station,
    "iPhones play live radio only in Single. Get a serious phone.",
  ],
  [
    iPad,
    station,
    "Safari plays live radio only in Single. Use a serious browser.",
  ],
  // Single has no recordings of other platforms, so it isn't the way out for those.
  [iPhone, playlist, "iPhones can't play this here. Get a serious phone."],
  [iPad, playlist, "Safari can't play this here. Use a serious browser."],
] as const)("%s says what is true of %j", (userAgent, radio, words) => {
  const browser = installBrowser();
  Object.defineProperty(navigator, "userAgent", { value: userAgent });
  try {
    expect(() => assertSupportedRadioGraph(radio)).toThrow(words);
  } finally {
    browser.restore();
  }
});

test("with a delay not even Single plays live radio there, and nobody is sent to it", () => {
  const browser = installBrowser();
  Object.defineProperty(navigator, "userAgent", { value: iPhone });
  const settings = spyOn(
    settingsStore,
    "shouldUseNativeSinglePlayback"
  ).mockReturnValue(false);
  try {
    expect(() => assertSupportedRadioGraph(station)).toThrow(
      "iPhones can't play live radio with your output settings. Get a serious phone."
    );
  } finally {
    settings.mockRestore();
    browser.restore();
  }
});
