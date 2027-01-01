import type { Radio } from "./types.js";

export type RadioSourceKind = "station" | "media";

export function isLiveRadioSource(
  radio: Radio,
  sourceKind?: RadioSourceKind
): boolean {
  const platform = radio.platformMetadata?.platform;
  return (
    platform === "radio-browser" ||
    platform === "radiogarden" ||
    (!platform && sourceKind !== "media")
  );
}
