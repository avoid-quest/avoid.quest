import { describe, expect, test } from "bun:test";

import type { Radio } from "@/lib/audio/playback/types";

import { clampSpeed, streamFormatOf } from "./source-strip";

describe("source strip", () => {
  test.each([
    [0.25, 0.5],
    [0.5, 0.5],
    [1.25, 1.25],
    [3, 2],
    [Number.NaN, 1],
  ])("clamps a speed of %p to %p", (speed, expected) => {
    expect(clampSpeed(speed)).toBe(expected);
  });

  test("names a stream HLS or progressive the way a DJ deck loads it", () => {
    const station: Radio = {
      name: "Station",
      streamUrl: "https://radio.example/live.mp3",
    };
    expect(streamFormatOf(station, station.streamUrl)).toBe("progressive");
    expect(
      streamFormatOf(
        { ...station, streamUrl: "https://radio.example/live.m3u8" },
        "https://radio.example/live.m3u8"
      )
    ).toBe("hls");
    expect(
      streamFormatOf(
        {
          ...station,
          platformMetadata: {
            hls: true,
            itemType: "station",
            platform: "radio-browser",
            stationUuid: "uuid",
            url: station.streamUrl,
          },
        },
        station.streamUrl
      )
    ).toBe("hls");
  });
});
