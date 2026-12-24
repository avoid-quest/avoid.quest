import {
  resolvePublicHostnameWithDoh,
  SourceRequestConfig,
  validatePublicHttpUrl,
  validateResolvedPublicHttpUrl,
} from "@avoid.quest/sources";
import type { Media, PublicHostnameResolver } from "@avoid.quest/sources";
import { RadioBrowser } from "@avoid.quest/sources/radio-browser";
import type { RadioBrowserMedia } from "@avoid.quest/sources/radio-browser";
import {
  parseRadioGardenChannelId,
  RadioGarden,
} from "@avoid.quest/sources/radio-garden";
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

const RADIO_GARDEN_ID_PREFIX = "radio-garden:";
/** Each asks DNS two questions, and a Worker waits for six answers at a time. */
const ADDRESS_CHECK_CONCURRENCY = 3;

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

/** Asks for each hostname once, also while its answer is still on the way. */
function shareLookups(
  resolveHostname: PublicHostnameResolver
): PublicHostnameResolver {
  const lookups = new Map<string, ReturnType<PublicHostnameResolver>>();
  return (hostname, options) => {
    const lookup = lookups.get(hostname) ?? resolveHostname(hostname, options);
    lookups.set(hostname, lookup);
    return lookup;
  };
}

/** The found stations whose stream passes the address check. */
async function toSafeRadioBrowserStations(
  items: readonly RadioBrowserMedia[],
  resolveHostname: PublicHostnameResolver | false
): Promise<RadioBrowserStation[]> {
  const sharedResolver =
    resolveHostname === false ? false : shareLookups(resolveHostname);
  const urls = await runtime.runPromise(
    Effect.forEach(
      items,
      ({ station }) =>
        // Rejects with the DNS failure itself, which is what gets reported.
        Effect.promise(() =>
          validatePublicHttpsStreamUrl(station.streamUrl, sharedResolver)
        ),
      { concurrency: ADDRESS_CHECK_CONCURRENCY }
    )
  );
  const stations: RadioBrowserStation[] = [];
  for (const [index, { station }] of items.entries()) {
    const url = urls[index];
    if (url) {
      stations.push({
        bitrate: station.bitrate,
        codec: station.codec,
        country: station.country,
        favicon: asSafePublicHttpUrl(station.favicon),
        hls: station.hls,
        homepage: asSafePublicHttpUrl(station.homepage),
        lastCheckOk: station.lastCheckOk,
        lastCheckTime: station.lastCheckTime ?? "",
        name: station.name,
        state: station.state,
        stationUuid: station.stationUuid,
        tags: [...station.tags],
        url,
        urlResolved: url,
      });
    }
  }
  return stations;
}

export function searchCachedRadioBrowser(
  cache: MetadataCache,
  query: string,
  limit: number,
  resolveHostname: PublicHostnameResolver | false = resolvePublicHostnameWithDoh
): Promise<RadioBrowserStation[]> {
  return cacheMetadata({
    cache,
    key: ["radio-browser", "search-v4", query, limit],
    retrieve: async () => {
      const page = await runtime.runPromise(
        RadioBrowser.search(query, { httpsOnly: true, limit }).pipe(
          Effect.provideService(SourceRequestConfig, { cacheTtlMs: 0 })
        )
      );
      return toSafeRadioBrowserStations(page.items, resolveHostname);
    },
    // Asking again sooner brings no fresher address, not even a signed one:
    // the directory renews it when it checks the station, about once a day.
    ttl: DIRECTORY_SEARCH_TTL,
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
