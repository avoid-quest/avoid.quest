import { SourceRequestConfig } from "@avoid.quest/sources";
import type { Media } from "@avoid.quest/sources";
import {
  parseRadioBrowserUuid,
  RadioBrowser,
} from "@avoid.quest/sources/radio-browser";
import {
  parseRadioGardenChannelId,
  RadioGarden,
} from "@avoid.quest/sources/radio-garden";
import {
  cachePublicHostnameResolver,
  resolvePublicHostnameWithDoh,
  validatePublicHttpUrl,
  validateResolvedPublicHttpUrl,
} from "@avoid.quest/url-policy";
import type { PublicHostnameResolver } from "@avoid.quest/url-policy";
import { Effect } from "effect";

import {
  cacheMetadata,
  DIRECTORY_SEARCH_TTL,
  STATION_METADATA_TTL,
} from "@/lib/metadata/cache";
import type { MetadataCache } from "@/lib/metadata/cache";
import type {
  RadioBrowserStation,
  RadioGardenMetadata,
  RadioGardenSearchResult,
} from "@/lib/platform-types";
import { runtime } from "@/lib/worker-runtime";

const RADIO_BROWSER_ID_PREFIX = "radio-browser:";
const RADIO_GARDEN_ID_PREFIX = "radio-garden:";
const RADIO_BROWSER_MEDIA_CONCURRENCY = 6;

type CachedRadioGardenMetadataResult =
  | { success: true; metadata: RadioGardenMetadata }
  | { success: false; error: string };

export type CachedRadioGardenItemResult =
  | { success: true; metadata: RadioGardenMetadata; streamUrl: string }
  | { success: false; error: string };

function asSafePublicHttpUrl(value: string | undefined): string {
  if (!value) {
    return "";
  }
  const validation = validatePublicHttpUrl(value);
  if (!validation.ok) {
    return "";
  }
  if (validation.parsed.username || validation.parsed.password) {
    return "";
  }
  return validation.url;
}

function hasPublicPlaybackUrl(value: string): boolean {
  if (!value) {
    return true;
  }
  const url = new URL(value);
  // Query-bearing playback URLs may contain expiring signatures or sessions.
  return !(url.search || url.username || url.password);
}

function splitPlaceCountry(subtitle: string | undefined): {
  placeTitle: string;
  countryTitle: string;
} {
  if (!subtitle) {
    return { countryTitle: "", placeTitle: "" };
  }
  const parts = subtitle
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length >= 2) {
    return {
      countryTitle: parts.slice(1).join(", "),
      placeTitle: parts[0] ?? "",
    };
  }
  return { countryTitle: "", placeTitle: parts[0] ?? "" };
}

function parseRadioBrowserLocation(subtitle: string | undefined): {
  state: string;
  country: string;
} {
  if (!subtitle) {
    return { country: "", state: "" };
  }
  const locationPart = subtitle.split(" · ")[0]?.trim() ?? "";
  if (!locationPart) {
    return { country: "", state: "" };
  }
  const parts = locationPart
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length >= 2) {
    return {
      country: parts.at(-1) ?? "",
      state: parts.slice(0, -1).join(", "),
    };
  }
  return { country: parts[0] ?? "", state: "" };
}

function extractRadioBrowserUuid(media: Media): string {
  const stripped = media.id.startsWith(RADIO_BROWSER_ID_PREFIX)
    ? media.id.slice(RADIO_BROWSER_ID_PREFIX.length)
    : media.id;
  return parseRadioBrowserUuid(stripped) ?? stripped;
}

function extractRadioGardenId(media: Media): string {
  const stripped = media.id.startsWith(RADIO_GARDEN_ID_PREFIX)
    ? media.id.slice(RADIO_GARDEN_ID_PREFIX.length)
    : media.id;
  return parseRadioGardenChannelId(stripped) ?? stripped;
}

async function validatePublicHttpsStreamUrl(
  streamUrl: string,
  resolveHostname: PublicHostnameResolver | false,
  signal?: AbortSignal
): Promise<string | null> {
  const base = validatePublicHttpUrl(streamUrl);
  if (
    !base.ok ||
    base.parsed.protocol !== "https:" ||
    base.parsed.username ||
    base.parsed.password
  ) {
    return null;
  }
  let resolutionError: Error | undefined;
  const validation = await validateResolvedPublicHttpUrl(streamUrl, {
    resolveHostname:
      resolveHostname === false
        ? false
        : async (...args) => {
            try {
              return await resolveHostname(...args);
            } catch (cause) {
              resolutionError = new Error("Radio Browser DNS lookup failed", {
                cause,
              });
              throw resolutionError;
            }
          },
    signal,
  });
  // An unavailable resolver must not turn a partial search into a cacheable one.
  if (resolutionError) {
    throw resolutionError;
  }
  return validation.ok ? validation.url : null;
}

async function resolveRadioBrowserMediaList(
  items: readonly Media[],
  resolveHostname: PublicHostnameResolver | false
): Promise<RadioBrowserStation[]> {
  const cachedResolver: PublicHostnameResolver | false =
    resolveHostname === false
      ? false
      : cachePublicHostnameResolver(resolveHostname);

  const resolvedDeliveries = await runtime.runPromise(
    Effect.forEach(
      items,
      (item) => {
        const uuid = extractRadioBrowserUuid(item);
        return RadioBrowser.getMedia(uuid).pipe(
          Effect.map((delivery) => ({ delivery, item, uuid })),
          Effect.catchTags({
            InvalidInput: () => Effect.succeed(null),
            NotFound: () => Effect.succeed(null),
          })
        );
      },
      { concurrency: RADIO_BROWSER_MEDIA_CONCURRENCY }
    )
  );

  const stations: RadioBrowserStation[] = [];
  for (const entry of resolvedDeliveries) {
    if (!entry) {
      continue;
    }
    const primary = entry.delivery.primary ?? entry.delivery.audio?.[0];
    if (!primary?.url) {
      continue;
    }
    // biome-ignore lint/performance/noAwaitInLoops: fail closed on DNS outage without caching partial results
    const safeUrl = await validatePublicHttpsStreamUrl(
      primary.url,
      cachedResolver
    );
    if (!safeUrl) {
      continue;
    }
    const { country, state } = parseRadioBrowserLocation(entry.item.subtitle);
    const bitrateKbps =
      primary.bitrate !== undefined && primary.bitrate > 0
        ? Math.round(primary.bitrate / 1000)
        : 0;
    stations.push({
      bitrate: bitrateKbps,
      codec: primary.codec ?? "",
      country,
      favicon: asSafePublicHttpUrl(entry.item.images?.[0]?.url),
      hls: primary.protocol === "hls",
      homepage: "",
      lastCheckOk: true,
      lastCheckTime: "",
      name: entry.item.title,
      state,
      stationUuid: entry.uuid,
      tags: entry.item.tags ? [...entry.item.tags] : [],
      url: safeUrl,
      urlResolved: safeUrl,
    });
  }
  return stations;
}

export async function searchCachedRadioBrowser(
  cache: MetadataCache,
  query: string,
  limit: number,
  resolveHostname: PublicHostnameResolver | false = resolvePublicHostnameWithDoh
): Promise<RadioBrowserStation[]> {
  let retrieved: RadioBrowserStation[] | undefined;
  const stations = await cacheMetadata({
    cache,
    key: ["radio-browser", "search-v3", query, limit],
    retrieve: async () => {
      const page = await runtime.runPromise(
        RadioBrowser.search(query, { httpsOnly: true, limit }).pipe(
          Effect.provideService(SourceRequestConfig, { cacheTtlMs: 0 })
        )
      );
      retrieved = await resolveRadioBrowserMediaList(
        page.items,
        resolveHostname
      );
      return retrieved.map((station) =>
        hasPublicPlaybackUrl(station.url) &&
        hasPublicPlaybackUrl(station.urlResolved)
          ? station
          : { ...station, url: "", urlResolved: "" }
      );
    },
    ttl: DIRECTORY_SEARCH_TTL,
  });
  if (retrieved) {
    return retrieved;
  }
  const refresh = stations.filter(
    (station) => !(station.url || station.urlResolved)
  );
  if (refresh.length === 0) {
    return stations;
  }
  // Keep search metadata shared without persisting expiring/session URLs.
  const cachedResolver: PublicHostnameResolver | false =
    resolveHostname === false
      ? false
      : cachePublicHostnameResolver(resolveHostname);
  const refreshedEntries = await runtime.runPromise(
    Effect.forEach(
      refresh,
      (station) =>
        RadioBrowser.getMedia(station.stationUuid).pipe(
          Effect.map((delivery) => ({
            delivery,
            stationUuid: station.stationUuid,
          })),
          Effect.catchTags({
            InvalidInput: () => Effect.succeed(null),
            NotFound: () => Effect.succeed(null),
          })
        ),
      { concurrency: RADIO_BROWSER_MEDIA_CONCURRENCY }
    )
  );
  const freshUrls = new Map<string, string>();
  for (const entry of refreshedEntries) {
    const streamUrl = entry?.delivery.primary?.url;
    if (!(entry && streamUrl)) {
      continue;
    }
    // biome-ignore lint/performance/noAwaitInLoops: validate refreshed stream URLs before returning
    const safeUrl = await validatePublicHttpsStreamUrl(
      streamUrl,
      cachedResolver
    );
    if (safeUrl) {
      freshUrls.set(entry.stationUuid, safeUrl);
    }
  }
  return stations.flatMap((station) => {
    if (station.url || station.urlResolved) {
      return [station];
    }
    const freshUrl = freshUrls.get(station.stationUuid);
    return freshUrl
      ? [{ ...station, url: freshUrl, urlResolved: freshUrl }]
      : [];
  });
}

function mapRadioGardenSearchMedia(media: Media): RadioGardenSearchResult {
  const channelId = extractRadioGardenId(media);
  const { countryTitle, placeTitle } = splitPlaceCountry(media.subtitle);
  return {
    channelId,
    countryTitle,
    placeTitle,
    subtitle: media.subtitle ?? "",
    title: media.title,
    url: media.url,
    ...(media.description ? { website: media.description } : {}),
  };
}

function mapRadioGardenMetadata(media: Media): RadioGardenMetadata {
  const channelId = extractRadioGardenId(media);
  const { countryTitle, placeTitle } = splitPlaceCountry(media.subtitle);
  return {
    channelId,
    ...(countryTitle ? { countryTitle } : {}),
    itemType: "channel",
    name: media.title,
    ...(placeTitle ? { placeTitle } : {}),
    platform: "radiogarden",
    ...(media.subtitle ? { subtitle: media.subtitle } : {}),
    url: media.url,
    ...(media.description ? { website: media.description } : {}),
  };
}

export async function resolveRadioGardenStreamUrl(
  channelId: string
): Promise<string> {
  const delivery = await runtime.runPromise(RadioGarden.getMedia(channelId));
  const streamUrl = delivery.primary?.url ?? delivery.audio?.[0]?.url;
  if (!streamUrl) {
    throw new Error("Radio Garden did not return a playable stream URL");
  }
  return streamUrl;
}

export function searchCachedRadioGarden(
  cache: MetadataCache,
  query: string
): Promise<RadioGardenSearchResult[]> {
  return cacheMetadata({
    cache,
    key: ["radio-garden", "search", query],
    retrieve: async () => {
      const page = await runtime.runPromise(RadioGarden.search(query));
      return page.items.map(mapRadioGardenSearchMedia);
    },
    ttl: DIRECTORY_SEARCH_TTL,
  });
}

export async function getCachedRadioGardenItem(
  cache: MetadataCache,
  channelId: string
): Promise<CachedRadioGardenItemResult> {
  const result = await cacheMetadata<CachedRadioGardenMetadataResult>({
    cache,
    key: ["radio-garden", "station", channelId],
    retrieve: async () => {
      const media = await runtime.runPromise(RadioGarden.get(channelId));
      return {
        metadata: mapRadioGardenMetadata(media),
        success: true,
      };
    },
    shouldCache: (value) => value.success,
    ttl: STATION_METADATA_TTL,
  });
  return result.success
    ? { ...result, streamUrl: await resolveRadioGardenStreamUrl(channelId) }
    : result;
}
