import { describe, expect, test } from "bun:test";

import {
  parseHlsManifest,
  parseM3u,
  parsePlaylist,
  parsePls,
} from "@avoid.quest/sources";

describe("@avoid.quest/sources playlist parsers", () => {
  test("parses M3U with EXTINF metadata and resolves relative URLs", () => {
    const content = `#EXTM3U
#EXTINF:180,Artist - Track One
/audio/track1.mp3
#EXTINF:-1,Live Stream
https://example.com/live`;

    const result = parseM3u(content, "https://example.com/playlists/list.m3u");
    expect(result.format).toBe("m3u");
    expect(result.entries).toHaveLength(2);
    expect(result.entries[0]).toMatchObject({
      durationSeconds: 180,
      title: "Artist - Track One",
      url: "https://example.com/audio/track1.mp3",
    });
    expect(result.entries[1]).toMatchObject({
      title: "Live Stream",
      url: "https://example.com/live",
    });
    expect(result.entries[1]?.durationSeconds).toBeUndefined();
  });

  test("parses PLS playlists ordered by entry index", () => {
    const content = `[playlist]
File2=https://example.com/two.mp3
Title2=Second Track
Length2=240
File1=https://example.com/one.mp3
Title1=First Track
Length1=180
NumberOfEntries=2
Version=2`;

    const result = parsePls(content);
    expect(result.format).toBe("pls");
    expect(result.entries).toHaveLength(2);
    expect(result.entries[0]).toMatchObject({
      durationSeconds: 180,
      title: "First Track",
      url: "https://example.com/one.mp3",
    });
    expect(result.entries[1]).toMatchObject({
      durationSeconds: 240,
      title: "Second Track",
      url: "https://example.com/two.mp3",
    });
  });

  test("auto-detects PLS vs M3U via parsePlaylist", () => {
    const pls = parsePlaylist(
      "[playlist]\nFile1=https://example.com/stream.mp3\nTitle1=Station\n"
    );
    expect(pls.format).toBe("pls");
    expect(pls.entries[0]?.url).toBe("https://example.com/stream.mp3");

    const m3u = parsePlaylist(
      "#EXTM3U\n#EXTINF:120,Track\nhttps://example.com/track.mp3\n"
    );
    expect(m3u.format).toBe("m3u");
    expect(m3u.entries[0]?.url).toBe("https://example.com/track.mp3");
  });

  test("parses HLS media manifests via parseHlsManifest", () => {
    const manifest = parseHlsManifest(
      `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-TARGETDURATION:6
#EXTINF:6.0,
seg1.ts
#EXT-X-ENDLIST`,
      "https://cdn.example.com/hls/index.m3u8"
    );
    expect(manifest.kind).toBe("media");
    if (manifest.kind === "media") {
      expect(manifest.isLive).toBe(false);
      expect(manifest.segments[0]?.url).toBe(
        "https://cdn.example.com/hls/seg1.ts"
      );
    }
  });
});
