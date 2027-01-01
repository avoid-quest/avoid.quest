import type { SourceItem } from "@avoid.quest/sources";

import { thumbnailOf } from "@/lib/cover";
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

export function toSearchResult(item: SourceItem): UnifiedSearchResult[] {
  const platform = PLATFORMS[item.source];
  if (!platform) {
    return [];
  }
  return [
    {
      artist:
        (platform === "radio-shows" ? item.subtitle : item.creator?.name) ?? "",
      ...(item.durationSec === undefined ? {} : { duration: item.durationSec }),
      id: `${platform}-${item.id}`,
      ...(item.type === "collection" ? { isList: true as const } : {}),
      platform,
      ...(item.type === "media" && item.streamable === false
        ? { streamable: false }
        : {}),
      ...thumbnailOf(item),
      title: item.title,
      type: typeOf(item),
      url: item.url,
    },
  ];
}

export function toListEntry(item: SourceItem): UnifiedSearchResult[] {
  return toSearchResult(item).map((entry) => ({
    ...entry,
    ...(entry.platform === "radio-shows" ? { artist: "" } : {}),
    ...(item.publishedAt ? { publishedAt: item.publishedAt } : {}),
  }));
}
