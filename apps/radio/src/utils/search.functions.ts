import type { SourceItem } from "@avoid.quest/sources";
import { Bandcamp } from "@avoid.quest/sources/bandcamp";
import { Mixcloud } from "@avoid.quest/sources/mixcloud";
import { SoundCloud } from "@avoid.quest/sources/soundcloud";
import { createServerFn } from "@tanstack/react-start";
import { Effect } from "effect";
import { z } from "zod";

import type {
  BandcampSearchFilter,
  BandcampSearchResult,
  MixcloudSearchResult,
  SoundCloudSearchResult,
} from "@/lib/platform-types";
import { runtime } from "@/lib/worker-runtime";

import { rateLimitMiddleware } from "./middleware";
import { failAs, SEARCH_FAILED, validateServerInput } from "./server-input";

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

export const bandcampSearch = createServerFn({ method: "POST" })
  .middleware([rateLimitMiddleware("bandcamp-search")])
  .validator(validateServerInput(BandcampSearchSchema))
  .handler(({ data }) => {
    const filter =
      data.filter === "" ? undefined : BANDCAMP_FILTER_MAP[data.filter];
    return runtime.runPromise(
      Bandcamp.Bandcamp.use((bandcamp) =>
        bandcamp.search(data.query, filter ? { filter } : undefined)
      ).pipe(
        Effect.map((page) => ({
          results: page.items
            .map(mapBandcampSearchItem)
            .filter((entry): entry is BandcampSearchResult => entry !== null),
        })),
        failAs({ ...SEARCH_FAILED, code: "BANDCAMP_SEARCH_FAILED" })
      )
    );
  });

const SoundCloudSearchSchema = z.object({
  query: z.string().min(1, "Search query is required").max(200),
});

export const soundcloudSearch = createServerFn({ method: "POST" })
  .middleware([rateLimitMiddleware("soundcloud-search")])
  .validator(validateServerInput(SoundCloudSearchSchema))
  .handler(({ data }) =>
    runtime.runPromise(
      SoundCloud.SoundCloud.use((soundcloud) =>
        soundcloud.search(data.query)
      ).pipe(
        Effect.map((page) => ({
          results: page.items.map((item): SoundCloudSearchResult => ({
            artist: item.creator?.name ?? "",
            duration: item.durationSec ?? 0,
            id: item.id,
            ...(item.images?.[0]?.url ? { thumbnail: item.images[0].url } : {}),
            title: item.title,
            url: item.url,
          })),
        })),
        failAs({ ...SEARCH_FAILED, code: "SOUNDCLOUD_SEARCH_FAILED" })
      )
    )
  );

const MixcloudSearchSchema = z.object({
  query: z.string().min(1, "Search query is required").max(200),
});

export const mixcloudSearch = createServerFn({ method: "POST" })
  .middleware([rateLimitMiddleware("mixcloud-search")])
  .validator(validateServerInput(MixcloudSearchSchema))
  .handler(({ data }) =>
    runtime.runPromise(
      Mixcloud.Mixcloud.use((mixcloud) => mixcloud.search(data.query)).pipe(
        Effect.map((page) => ({
          results: page.items.map((item): MixcloudSearchResult => ({
            artist: item.creator?.name ?? "",
            ...(item.durationSec === undefined
              ? {}
              : { duration: item.durationSec }),
            id: item.id,
            ...(item.images?.[0]?.url ? { thumbnail: item.images[0].url } : {}),
            title: item.title,
            url: item.url,
          })),
        })),
        failAs({ ...SEARCH_FAILED, code: "MIXCLOUD_SEARCH_FAILED" })
      )
    )
  );
