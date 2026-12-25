import type { SourceItem } from "@avoid.quest/sources";

import type {
  SearchResultType,
  UnifiedSearchResult,
} from "@/lib/platform-types";

const PLATFORMS: Readonly<Record<string, UnifiedSearchResult["platform"]>> = {
  bandcamp: "bandcamp",
  mixcloud: "mixcloud",
  radio: "radio-shows",
  soundcloud: "soundcloud",
  spotify: "spotify",
  youtube: "youtube",
};

export function typeOf(item: SourceItem): SearchResultType {
  switch (item.kind) {
    case "album":
    case "artist":
    case "episode":
    case "playlist":
    case "video": {
      return item.kind;
    }
    case "profile": {
      return "user";
    }
    case "series": {
      return "show";
    }
    default: {
      if (item.type === "collection") {
        return "collection";
      }
      return item.source === "mixcloud" ? "show" : "track";
    }
  }
}

/** What kit found, as a row to pick from. None for what Radio doesn't play. */
export function toSearchResult(item: SourceItem): UnifiedSearchResult[] {
  const platform = PLATFORMS[item.source];
  if (!platform) {
    return [];
  }
  return [
    {
      // An episode's own line says its station, its show and its day.
      artist:
        (platform === "radio-shows" ? item.subtitle : item.creator?.name) ?? "",
      ...(item.durationSec === undefined ? {} : { duration: item.durationSec }),
      id: `${platform}-${item.id}`,
      ...(item.type === "collection" ? { isList: true as const } : {}),
      platform,
      ...(item.type === "media" && item.streamable === false
        ? { streamable: false }
        : {}),
      ...(item.images?.[0]?.url ? { thumbnail: item.images[0].url } : {}),
      title: item.title,
      type: typeOf(item),
      url: item.url,
    },
  ];
}

/** The same in a list, which says already whose it all is. */
export function toListEntry(item: SourceItem): UnifiedSearchResult[] {
  return toSearchResult(item).map((entry) => ({
    ...entry,
    ...(entry.platform === "radio-shows" ? { artist: "" } : {}),
    ...(item.publishedAt ? { publishedAt: item.publishedAt } : {}),
  }));
}
