import { isStored } from "@/lib/audio/effects/old-names";

const isNewer = ({ itemType, platform }: Record<string, unknown>): boolean =>
  platform === "radio-shows" ||
  (platform === "mixcloud" && (itemType === "playlist" || itemType === "user"));

export function forOlderReleases(key: string, value: unknown): unknown {
  if (key === "newer" || !isStored(value)) {
    return value;
  }
  if (key === "platformMetadata" && isNewer(value)) {
    const { itemType, name, platform, tracks } = value;
    return {
      ...value,
      fileName: typeof name === "string" ? name : "",
      itemType: tracks ? "playlist" : "track",
      newer: { itemType, platform },
      platform: "static-audio",
    };
  }
  if (value.searchPlatform === "radio-shows") {
    const { searchPlatform, ...data } = value;
    return { ...data, newer: { searchPlatform } };
  }
  return value;
}

export function readNewerSource(_key: string, value: unknown): unknown {
  if (!(isStored(value) && isStored(value.newer))) {
    return value;
  }
  const { fileName: _, newer, ...rest } = value;
  return { ...rest, ...newer };
}
