import { afterEach, expect, test } from "bun:test";

import type { Player } from "@avoid.quest/media/player";

import { standIn } from "@/lib/test-values";

import { modes } from "./current";
import { getDeckProgress, getDeckSound } from "./sound";
import type { DeckTrack } from "./track";

type Open = Player<DeckTrack>;

const item: DeckTrack = { id: "sound", radio: { name: "A", streamUrl: "" } };
const playerOf = (duration?: number, position = 7) =>
  standIn<Open>({
    state: { channels: { "deck-a": { duration, item } }, outputs: {} },
    time: () => position,
  });

afterEach(() => {
  modes.player = undefined;
});

test("while no mode is on nothing plays, and nothing is measured", () => {
  expect(getDeckProgress("sound")).toBeNull();
  expect(getDeckSound("sound")).toBeNull();
});

test("a sound is found by its track, and a station has no end", () => {
  modes.player = playerOf();
  expect(getDeckProgress("sound")).toEqual({
    duration: Number.POSITIVE_INFINITY,
    position: 7,
  });
  modes.player = playerOf(60);
  expect(getDeckProgress("sound")).toEqual({ duration: 60, position: 7 });
  expect(getDeckSound("sound")?.deckId).toBe("deck-a");
  // One that a deck doesn't play yet, or no more.
  expect(getDeckProgress("other")).toBeNull();
});

test("before anything of it is there, it has no time to show", () => {
  modes.player = playerOf(undefined, 0);
  expect(getDeckProgress("sound")).toBeNull();
  modes.player = playerOf(60, 0);
  expect(getDeckProgress("sound")).toEqual({ duration: 60, position: 0 });
});
