import { describe, expect, test } from "bun:test";

import { interleaveBySource } from "./search";

describe("interleaveBySource", () => {
  test("shows every provider in the first 25 results, round-robin", () => {
    const sources = ["youtube", "soundcloud", "bandcamp", "radio-garden"];
    const items = sources.flatMap((source) =>
      Array.from({ length: 10 }, (_, rank) => ({ rank, source }))
    );

    const displayed = interleaveBySource(items).slice(0, 25);

    expect(new Set(displayed.map((item) => item.source))).toEqual(
      new Set(sources)
    );
    expect(displayed.slice(0, 8)).toEqual([
      { rank: 0, source: "youtube" },
      { rank: 0, source: "soundcloud" },
      { rank: 0, source: "bandcamp" },
      { rank: 0, source: "radio-garden" },
      { rank: 1, source: "youtube" },
      { rank: 1, source: "soundcloud" },
      { rank: 1, source: "bandcamp" },
      { rank: 1, source: "radio-garden" },
    ]);
  });
});
