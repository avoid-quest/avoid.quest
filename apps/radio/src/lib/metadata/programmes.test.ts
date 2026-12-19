import { expect, test } from "bun:test";

import { SourceRequestConfig } from "@avoid.quest/sources";
import { Radio } from "@avoid.quest/sources/radio";
import { Effect } from "effect";

import { metadataSources, runtime } from "@/lib/worker-runtime";

import {
  MAX_PROGRAMMES_PER_CHANNEL,
  normalizeProgrammes,
  PROGRAMME_HORIZON_MS,
  programmeTimestamp,
} from "./programmes";
import { withWallClock } from "./retrieval";

const now = Date.parse("2026-10-23T12:30:00Z");

test("programmeTimestamp rejects ambiguous local times and invalid calendar dates", () => {
  expect(programmeTimestamp("2026-10-23T12:00:00Z")).toBe(
    Date.parse("2026-10-23T12:00:00Z")
  );
  expect(programmeTimestamp("2026-10-23T14:00:00+02:00")).toBe(
    Date.parse("2026-10-23T12:00:00Z")
  );
  expect(programmeTimestamp("2026-10-23T12:00:00")).toBeNull();
  expect(programmeTimestamp("2026-02-30T12:00:00Z")).toBeNull();
});

test("normalizeProgrammes filters out-of-window, invalid, and oversized entries", () => {
  const validStart = now - 30 * 60_000;
  const validEnd = now + 30 * 60_000;
  const normalized = normalizeProgrammes(
    [
      {
        categories: [" Jazz ", ""],
        description: "  Live   show ",
        end: validEnd,
        images: [
          { url: "https://example.com/art.jpg" },
          { url: "javascript:alert(1)" },
        ],
        start: validStart,
        title: " Current   Show ",
      },
      {
        end: now - 1000,
        start: now - 60_000,
        title: "Already ended",
      },
      {
        end: validStart,
        start: validEnd,
        title: "Reversed",
      },
      {
        end: now + PROGRAMME_HORIZON_MS * 3,
        start: now + PROGRAMME_HORIZON_MS * 2,
        title: "Too far ahead",
      },
    ],
    now
  );

  expect(normalized).toEqual([
    {
      categories: ["Jazz"],
      description: "Live show",
      end: validEnd,
      images: [{ url: "https://example.com/art.jpg" }],
      start: validStart,
      title: "Current Show",
    },
  ]);

  const capped = normalizeProgrammes(
    Array.from({ length: 100 }, (_, index) => ({
      end: now + (index + 2) * 60_000,
      start: now + (index + 1) * 60_000,
      title: `Slot ${index}`,
    })),
    now
  );
  expect(capped).toHaveLength(MAX_PROGRAMMES_PER_CHANNEL);
});

test("Radio.getSchedule parses NTS current and next BroadcastProgramme slots", async () => {
  const programmes = await runtime.runPromise(
    withWallClock(
      Radio.getSchedule("nts-1").pipe(
        Effect.provideService(SourceRequestConfig, { cacheTtlMs: 0 }),
        Effect.provide(
          metadataSources(() =>
            Promise.resolve(
              Response.json({
                results: [
                  {
                    channel_name: "1",
                    now: {
                      broadcast_title: "Current show",
                      embeds: {
                        details: {
                          description: "Programme description",
                          genres: [{ value: "Jazz" }, { value: "Soul" }],
                          media: {
                            picture_medium:
                              "https://media2.ntslive.co.uk/art.jpg",
                          },
                        },
                      },
                      end_timestamp: "2026-10-23T13:00:00Z",
                      start_timestamp: "2026-10-23T12:00:00Z",
                    },
                    next: {
                      broadcast_title: "Next show",
                      end_timestamp: "2026-10-23T14:00:00Z",
                      start_timestamp: "2026-10-23T13:00:00Z",
                    },
                  },
                ],
              })
            )
          )
        )
      ),
      () => now
    )
  );

  expect(programmes).toHaveLength(2);
  expect(programmes[0]).toMatchObject({
    categories: ["Jazz", "Soul"],
    description: "Programme description",
    end: now + 30 * 60_000,
    images: [{ url: "https://media2.ntslive.co.uk/art.jpg" }],
    start: now - 30 * 60_000,
    title: "Current show",
  });
  expect(programmes[1]).toMatchObject({
    end: now + 90 * 60_000,
    start: now + 30 * 60_000,
    title: "Next show",
  });
});
