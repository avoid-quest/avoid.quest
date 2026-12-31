import { isStored } from "@/lib/audio/effects/old-names";

/** What releases before past shows (December 2026) refuse, and drop with a deck's tracks. */
const isNewer = ({ itemType, platform }: Record<string, unknown>): boolean =>
  platform === "radio-shows" ||
  (platform === "mixcloud" && (itemType === "playlist" || itemType === "user"));

/**
 * For `JSON.stringify`: a source as an audio file, which every release plays
 * and saves with all that is in it. So a tab with an older release, or a step
 * back to one, costs nobody a deck. `readNewerSource` reads it back.
 */
export function forOlderReleases(key: string, value: unknown): unknown {
  // Its own part comes by here, too.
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

/** For `JSON.parse`: what `forOlderReleases` wrote, whichever release saved it since. */
export function readNewerSource(_key: string, value: unknown): unknown {
  if (!(isStored(value) && isStored(value.newer))) {
    return value;
  }
  const { fileName: _, newer, ...rest } = value;
  return { ...rest, ...newer };
}
