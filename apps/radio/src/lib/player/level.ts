import type { StereoMeterReading } from "@avoid.quest/media/routing";

import type { DeckId } from "@/lib/dj-deck";

import { modes } from "./current";
import { getDeckSound } from "./sound";

type Level = Pick<
  StereoMeterReading,
  "leftPeak" | "leftRms" | "rightPeak" | "rightRms"
>;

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

const playerLevel = (id: string): Level | undefined => {
  const { player } = modes;
  const level = player?.level(id);
  return id === "main" ? louderOf(level, player?.level("direct")) : level;
};

export const levelReader =
  (soundId: string | null): (() => Level | undefined) =>
  () =>
    soundId === null
      ? undefined
      : playerLevel(
          soundId === MASTER ? "main" : (getDeckSound(soundId)?.deckId ?? "")
        );

export const deskLevelReader =
  (id: DeckId | "main"): (() => Level | undefined) =>
  () =>
    playerLevel(id);
