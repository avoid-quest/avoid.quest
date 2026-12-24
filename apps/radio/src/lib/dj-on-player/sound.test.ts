import { afterEach, expect, test } from "bun:test";

import type { Player } from "@avoid.quest/media/player";

import { djOnPlayer } from "./current";
import { getDeckProgress, getDeckSound } from "./sound";
import type { DeckTrack } from "./track";

type Open = Player<DeckTrack>;

const item: DeckTrack = { id: "sound", radio: { name: "A", streamUrl: "" } };
const playerOf = (duration?: number) =>
  ({
    state: { channels: { "deck-a": { duration, item } }, outputs: {} },
    time: () => 7,
  }) as unknown as Open;

afterEach(() => {
  djOnPlayer.player = undefined;
});

test("without the player everything asks the engine of today", () => {
  expect(getDeckProgress("sound")).toBeNull();
  expect(getDeckSound("sound")).toBeNull();
});

test("a sound is found by its track, and a station has no end", () => {
  djOnPlayer.player = playerOf();
  expect(getDeckProgress("sound")).toEqual({
    duration: Number.POSITIVE_INFINITY,
    position: 7,
  });
  djOnPlayer.player = playerOf(60);
  expect(getDeckProgress("sound")).toEqual({ duration: 60, position: 7 });
  expect(getDeckSound("sound")?.deckId).toBe("deck-a");
  // One that a deck doesn't play yet, or no more.
  expect(getDeckProgress("other")).toBeNull();
});
