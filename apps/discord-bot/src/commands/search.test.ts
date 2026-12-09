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
    expect(displayed).toEqual(
      Array.from({ length: 7 }, (_, rank) =>
        sources.map((source) => ({ rank, source }))
      )
        .flat()
        .slice(0, 25)
    );
  });
});
