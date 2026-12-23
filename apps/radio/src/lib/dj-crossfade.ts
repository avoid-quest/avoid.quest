import { computeCrossfadeGains } from "@avoid.quest/media/effects";

function calculateDjCrossfadeVolumes(
  position: number,
  leftVolume: number,
  rightVolume: number
): [left: number, right: number] {
  const { gainA, gainB } = computeCrossfadeGains(position, "equalPower");
  return [gainA * leftVolume, gainB * rightVolume];
}

export { calculateDjCrossfadeVolumes };
