import { afterEach, describe, expect, test } from "bun:test";

import { onPlayer } from "./current";
import { pretendPlays } from "./fake-player";
import { MASTER, deskLevelReader, levelReader } from "./level";

const loud = (level: number) => ({
  leftPeak: level,
  leftRms: level,
  rightPeak: level,
  rightRms: level,
});

let stop = (): void => undefined;
afterEach(() => stop());

describe("how loud", () => {
  test("a sound is, by the deck that has it, and everything together", () => {
    const deck = pretendPlays("song", "n:a");
    ({ stop } = deck);
    deck.heard.level = 0.4;
    expect(levelReader("song")()).toEqual(loud(0.4));
    expect(levelReader(MASTER)()).toEqual(loud(0.4));
    expect(levelReader("another")()).toBeUndefined();
    deck.level.mockClear();
    // A meter that nobody sees asks for nothing, as the player measures what is asked for.
    expect(levelReader(null)()).toBeUndefined();
    expect(deck.level).not.toHaveBeenCalled();
  });

  test("a deck is once DJ mode is on: the screen is there before", () => {
    const read = deskLevelReader("deck-a");
    expect(read()).toBeUndefined();
    const deck = pretendPlays("song");
    ({ stop } = deck);
    expect(read()).toBeUndefined();
    deck.heard.level = 0.4;
    expect(read()).toEqual(loud(0.4));
  });

  test("the main speaker is, with a microphone that goes past its delay", () => {
    const deck = pretendPlays("song");
    ({ stop } = deck);
    const outputs = new Map([
      ["main", loud(0.1)],
      ["direct", loud(0.8)],
    ]);
    deck.level.mockImplementation((id) => outputs.get(id));
    expect(deskLevelReader("main")()).toEqual(loud(0.8));
    expect(onPlayer.player).toBeDefined();
  });
});
