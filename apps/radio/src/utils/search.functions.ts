import { runServerFn } from "@avoid.quest/error";
import type { AppResult } from "@avoid.quest/error";
import type { SourceItem } from "@avoid.quest/sources";
import { Bandcamp } from "@avoid.quest/sources/bandcamp";
import { Mixcloud } from "@avoid.quest/sources/mixcloud";
import { SoundCloud } from "@avoid.quest/sources/soundcloud";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import type {
  BandcampSearchFilter,
  BandcampSearchResult,
  MixcloudSearchResult,
  SoundCloudSearchResult,
  UnifiedSearchResult,
} from "@/lib/platform-types";
import { searchShows } from "@/lib/source-lists";
import { runtime } from "@/lib/worker-runtime";

import { rateLimitMiddleware } from "./middleware";
import { validateServerInput } from "./server-input";

const BANDCAMP_FILTER_MAP: Record<
  Exclude<BandcampSearchFilter, "">,
  "track" | "album" | "artist"
> = {
  a: "album",
  b: "artist",
  t: "track",
};

function resolveBandcampResultType(
  item: SourceItem
): BandcampSearchResult["type"] | null {
  if (item.type === "media") {
    return "track";
  }
  if (item.kind === "album") {
    return "album";
  }
  if (item.kind === "artist") {
    return "artist";
  }
  return null;
}

function mapBandcampSearchItem(item: SourceItem): BandcampSearchResult | null {
  const type = resolveBandcampResultType(item);
  if (!type) {
    return null;
  }
  return {
    ...(item.type === "media" && item.parent?.title
      ? { albumTitle: item.parent.title }
      : {}),
    artist: item.creator?.name ?? "",
    id: item.id,
    ...(item.images?.[0]?.url ? { thumbnail: item.images[0].url } : {}),
    title: item.title,
    type,
    url: item.url,
  };
}

const BandcampSearchSchema = z.object({
  filter: z.enum(["", "t", "a", "b"]).optional().default(""),
  query: z.string().min(1, "Search query is required").max(200),
});

export type BandcampSearchResponse = AppResult<{
  results: BandcampSearchResult[];
}>;

export const bandcampSearch = createServerFn({ method: "POST" })
  .middleware([rateLimitMiddleware("bandcamp-search")])
  .validator(validateServerInput(BandcampSearchSchema))
  .handler(({ data }): Promise<BandcampSearchResponse> =>
    runServerFn({
      fallback: {
        category: "dependency",
        code: "BANDCAMP_SEARCH_FAILED",
        expected: false,
        safeMessage: "Search failed",
        status: 500,
      },
      operation: "bandcampSearch",
      run: async () => {
        const filter =
          data.filter === "" ? undefined : BANDCAMP_FILTER_MAP[data.filter];
        const page = await runtime.runPromise(
          Bandcamp.search(data.query, filter ? { filter } : undefined)
        );
        const results = page.items
          .map(mapBandcampSearchItem)
          .filter((entry): entry is BandcampSearchResult => entry !== null);
        return { results };
      },
    })
  );

const SoundCloudSearchSchema = z.object({
  query: z.string().min(1, "Search query is required").max(200),
});

export type SoundCloudSearchResponse = AppResult<{
  results: SoundCloudSearchResult[];
}>;

export const soundcloudSearch = createServerFn({ method: "POST" })
  .middleware([rateLimitMiddleware("soundcloud-search")])
  .validator(validateServerInput(SoundCloudSearchSchema))
  .handler(({ data }): Promise<SoundCloudSearchResponse> =>
    runServerFn({
      fallback: {
        category: "dependency",
        code: "SOUNDCLOUD_SEARCH_FAILED",
        expected: false,
        safeMessage: "Search failed",
        status: 500,
      },
      operation: "soundcloudSearch",
      run: async () => {
        const page = await runtime.runPromise(SoundCloud.search(data.query));
        const results: SoundCloudSearchResult[] = page.items.map((item) => ({
          artist: item.creator?.name ?? "",
          duration: item.durationSec ?? 0,
          id: item.id,
          ...(item.streamable === false ? { streamable: false } : {}),
          ...(item.images?.[0]?.url ? { thumbnail: item.images[0].url } : {}),
          title: item.title,
          url: item.url,
        }));
        return { results };
      },
    })
  );

const MixcloudSearchSchema = z.object({
  query: z.string().min(1, "Search query is required").max(200),
});

export type MixcloudSearchResponse = AppResult<{
  results: MixcloudSearchResult[];
}>;

export const mixcloudSearch = createServerFn({ method: "POST" })
  .middleware([rateLimitMiddleware("mixcloud-search")])
  .validator(validateServerInput(MixcloudSearchSchema))
  .handler(({ data }): Promise<MixcloudSearchResponse> =>
    runServerFn({
      fallback: {
        category: "dependency",
        code: "MIXCLOUD_SEARCH_FAILED",
        expected: false,
        safeMessage: "Search failed",
        status: 500,
      },
      operation: "mixcloudSearch",
      run: async () => {
        const page = await runtime.runPromise(Mixcloud.search(data.query));
        const results: MixcloudSearchResult[] = page.items.map((item) => ({
          artist: item.creator?.name ?? "",
          ...(item.durationSec === undefined
            ? {}
            : { duration: item.durationSec }),
          id: item.id,
          ...(item.images?.[0]?.url ? { thumbnail: item.images[0].url } : {}),
          title: item.title,
          url: item.url,
        }));
        return { results };
      },
    })
  );

const ShowSearchSchema = z.object({
  query: z.string().min(1, "Search query is required").max(200),
});

/** Past shows and episodes of kit's stations. */
export const showSearch = createServerFn({ method: "POST" })
  .middleware([rateLimitMiddleware("show-search")])
  .validator(validateServerInput(ShowSearchSchema))
  .handler(({ data }): Promise<AppResult<{ results: UnifiedSearchResult[] }>> =>
    runServerFn({
      fallback: {
        category: "dependency",
        code: "SHOW_SEARCH_FAILED",
        expected: false,
        safeMessage: "Search failed",
        status: 500,
      },
      operation: "showSearch",
      run: async () => ({
        results: await runtime.runPromise(searchShows(data.query)),
      }),
    })
  );
