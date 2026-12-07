import { describe, expect, test } from "bun:test";

import type { Radio } from "@/lib/audio";

import {
  formatNowPlaying,
  formatRadioDocumentTitle,
  getMediaSessionText,
} from "./display";
import type { LiveStatus } from "./types";

function nowPlaying(
  metadata: Partial<Pick<LiveStatus, "artist" | "title">>
): LiveStatus {
  return {
    channelUrl: "https://example.com/radio.mp3",
    expiresAt: 2,
    isLive: true,
    metadataSource: "icy",
    sampledAt: 1,
    ...metadata,
  };
}

describe("metadata display formatting", () => {
  test("formats artist and title metadata", () => {
    expect(
      formatNowPlaying(nowPlaying({ artist: "Artist", title: "Title" }))
    ).toBe("Artist - Title");
  });

  test("renders title-only and artist-only metadata", () => {
    expect(formatNowPlaying(nowPlaying({ title: "Title" }))).toBe("Title");
    expect(formatNowPlaying(nowPlaying({ artist: "Artist" }))).toBe("Artist");
  });

  test("falls back from empty metadata title to the station name", () => {
    const radio: Radio = {
      name: "Station",
      streamUrl: "https://example.com/radio.mp3",
    };

    expect(
      formatRadioDocumentTitle({
        isPlaying: true,
        metadata: nowPlaying({ artist: "Artist", title: "" }),
        radio,
      })
    ).toBe("Station — radio.avoid.quest");
    expect(
      getMediaSessionText({
        metadata: nowPlaying({ title: "" }),
        radio,
      }).title
    ).toBe("Station");
  });

  test("uses station context before repeating the station name as artist", () => {
    const radio: Radio = {
      description: "Independent radio",
      name: "Station",
      placeTitle: "Torino",
      streamUrl: "https://example.com/radio.mp3",
    };

    expect(getMediaSessionText({ metadata: null, radio })).toEqual({
      artist: "Independent radio",
      title: "Station",
    });
  });

  test("names the station, not its description, under a known show", () => {
    const radio: Radio = {
      description: "A long paragraph about the station.",
      name: "Sygma Radio",
      streamUrl: "https://example.com/radio.mp3",
    };

    expect(
      getMediaSessionText({
        metadata: nowPlaying({ title: "GUESTS 113" }),
        radio,
      })
    ).toEqual({ artist: "Sygma Radio", title: "GUESTS 113" });
    expect(
      getMediaSessionText({
        metadata: nowPlaying({
          artist: "DJ Green Giant",
          title: "dj green giant",
        }),
        radio,
      })
    ).toEqual({ artist: "Sygma Radio", title: "dj green giant" });
  });
});
