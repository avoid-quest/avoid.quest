import type { StereoMeterReading } from "@avoid.quest/media/routing";

import type { DeckId } from "@/lib/dj-deck";

import { onPlayer } from "./current";
import { getDeckSound } from "./sound";

type Level = Pick<
  StereoMeterReading,
  "leftPeak" | "leftRms" | "rightPeak" | "rightRms"
>;

/** Everything that plays, after the master volume. */
export const MASTER = "master";

const louderOf = (
  a: Level | undefined,
  b: Level | undefined
): Level | undefined =>
  a && b
    ? {
        leftPeak: Math.max(a.leftPeak, b.leftPeak),
        leftRms: Math.max(a.leftRms, b.leftRms),
        rightPeak: Math.max(a.rightPeak, b.rightPeak),
        rightRms: Math.max(a.rightRms, b.rightRms),
      }
    : (a ?? b);

/** What the player says of a channel, or of its main speaker, without being asked to measure. */
const playerLevel = (id: string): Level | undefined => {
  const { player } = onPlayer;
  const level = player?.level(id);
  // A microphone goes past the delay of the main speaker, by an output of its own.
  return id === "main" ? louderOf(level, player?.level("direct")) : level;
};

/** What a `LevelMeter` reads: how loud a sound is after its fader, or `MASTER`. */
export const levelReader =
  (soundId: string | null): (() => Level | undefined) =>
  () =>
    soundId === null
      ? undefined
      : playerLevel(
          soundId === MASTER ? "main" : (getDeckSound(soundId)?.deckId ?? "")
        );

/** The same for DJ mode, of a deck or its main speaker. */
export const deskLevelReader =
  (id: DeckId | "main"): (() => Level | undefined) =>
  () =>
    playerLevel(id);
