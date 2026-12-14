import {
  NetworkError,
  PlaybackUnavailable,
  SourceErrorSchema,
  SourceRequestConfig,
} from "@avoid.quest/sources";
import type { Media, SourceError } from "@avoid.quest/sources";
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
import { Effect, Schema } from "effect";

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

const RADIO_BROWSER_ID_PREFIX = "radio-browser:";
const RADIO_GARDEN_ID_PREFIX = "radio-garden:";
const RADIO_BROWSER_MEDIA_CONCURRENCY = 6;
const isSourceError = Schema.is(SourceErrorSchema);

type CachedRadioGardenMetadataResult =
  | { success: true; metadata: RadioGardenMetadata }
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

function validatePublicHttpsStreamUrl(
  streamUrl: string,
  resolveHostname: PublicHostnameResolver | false
): Effect.Effect<string | null, NetworkError> {
  const base = validatePublicHttpUrl(streamUrl);
  if (
    !base.ok ||
    base.parsed.protocol !== "https:" ||
    base.parsed.username ||
    base.parsed.password
  ) {
    return Effect.succeed(null);
  }
  return Effect.tryPromise({
    catch: () =>
      new NetworkError({
        message: "Radio Browser DNS lookup failed",
        source: "radio-browser",
      }),
    try: async (signal) => {
      let resolutionError: unknown;
      const validation = await validateResolvedPublicHttpUrl(streamUrl, {
        resolveHostname:
          resolveHostname === false
            ? false
            : async (...args) => {
                try {
                  return await resolveHostname(...args);
                } catch (cause) {
                  resolutionError = cause;
                  throw cause;
                }
              },
        signal,
      });
      // An unavailable resolver must not turn a partial search into a cacheable one.
      if (resolutionError !== undefined) {
        throw resolutionError;
      }
      return validation.ok ? validation.url : null;
    },
  });
}

/** `cacheMetadata` around an Effect, retrieved with the caller's services. */
function cached<T, R>({
  retrieve,
  ...options
}: Omit<Parameters<typeof cacheMetadata<T>>[0], "retrieve"> & {
  retrieve: Effect.Effect<T, SourceError, R>;
}): Effect.Effect<T, SourceError, R> {
  return Effect.flatMap(Effect.context<R>(), (context) =>
    Effect.promise((signal) =>
      cacheMetadata({
        ...options,
        retrieve: () => Effect.runPromiseWith(context)(retrieve, { signal }),
      })
    )
  ).pipe(
    // The retrieval rejects with its SourceError; restore it as a failure.
    Effect.catchDefect((defect) =>
      isSourceError(defect) ? Effect.fail(defect) : Effect.die(defect)
    )
  );
}

/** Each station's stream; a station Radio Browser no longer has is null. */
function getStationDeliveries(uuids: readonly string[]) {
  return RadioBrowser.RadioBrowser.use((radioBrowser) =>
    Effect.forEach(
      uuids,
      (uuid) =>
        radioBrowser.getMedia(uuid).pipe(
          Effect.map((delivery) => ({ delivery, uuid })),
          Effect.catchTags({
            InvalidInput: () => Effect.succeed(null),
            NotFound: () => Effect.succeed(null),
          })
        ),
      { concurrency: RADIO_BROWSER_MEDIA_CONCURRENCY }
    )
  );
}

const resolveRadioBrowserMediaList = Effect.fnUntraced(function* (
  items: readonly Media[],
  resolveHostname: PublicHostnameResolver | false
) {
  const cachedResolver: PublicHostnameResolver | false =
    resolveHostname === false
      ? false
      : cachePublicHostnameResolver(resolveHostname);

  const deliveries = yield* getStationDeliveries(
    items.map(extractRadioBrowserUuid)
  );

  const stations: RadioBrowserStation[] = [];
  for (const [index, entry] of deliveries.entries()) {
    const item = items[index];
    if (!(entry && item)) {
      continue;
    }
    const primary = entry.delivery.primary ?? entry.delivery.audio?.[0];
    if (!primary?.url) {
      continue;
    }
    // One at a time: a DNS outage fails the search before anything is cached.
    const safeUrl = yield* validatePublicHttpsStreamUrl(
      primary.url,
      cachedResolver
    );
    if (!safeUrl) {
      continue;
    }
    const { country, state } = parseRadioBrowserLocation(item.subtitle);
    const bitrateKbps =
      primary.bitrate !== undefined && primary.bitrate > 0
        ? Math.round(primary.bitrate / 1000)
        : 0;
    stations.push({
      bitrate: bitrateKbps,
      codec: primary.codec ?? "",
      country,
      favicon: asSafePublicHttpUrl(item.images?.[0]?.url),
      hls: primary.protocol === "hls",
      homepage: "",
      lastCheckOk: true,
      lastCheckTime: "",
      name: item.title,
      state,
      stationUuid: entry.uuid,
      tags: item.tags ? [...item.tags] : [],
      url: safeUrl,
      urlResolved: safeUrl,
    });
  }
  return stations;
});

export const searchCachedRadioBrowser = Effect.fnUntraced(function* (
  cache: MetadataCache,
  query: string,
  limit: number,
  resolveHostname: PublicHostnameResolver | false = resolvePublicHostnameWithDoh
) {
  let retrieved: RadioBrowserStation[] | undefined;
  const stations = yield* cached({
    cache,
    key: ["radio-browser", "search-v3", query, limit],
    retrieve: Effect.gen(function* () {
      const page = yield* RadioBrowser.RadioBrowser.use((radioBrowser) =>
        radioBrowser.search(query, { httpsOnly: true, limit })
      ).pipe(Effect.provideService(SourceRequestConfig, { cacheTtlMs: 0 }));
      retrieved = yield* resolveRadioBrowserMediaList(
        page.items,
        resolveHostname
      );
      return retrieved.map((station) =>
        hasPublicPlaybackUrl(station.url) &&
        hasPublicPlaybackUrl(station.urlResolved)
          ? station
          : { ...station, url: "", urlResolved: "" }
      );
    }),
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
  const refreshedEntries = yield* getStationDeliveries(
    refresh.map((station) => station.stationUuid)
  );
  const freshUrls = new Map<string, string>();
  for (const entry of refreshedEntries) {
    const streamUrl = entry?.delivery.primary?.url;
    if (!(entry && streamUrl)) {
      continue;
    }
    const safeUrl = yield* validatePublicHttpsStreamUrl(
      streamUrl,
      cachedResolver
    );
    if (safeUrl) {
      freshUrls.set(entry.uuid, safeUrl);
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
});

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

export function resolveRadioGardenStreamUrl(channelId: string) {
  return RadioGarden.RadioGarden.use((radioGarden) =>
    radioGarden.getMedia(channelId)
  ).pipe(
    Effect.flatMap((delivery) => {
      const streamUrl = delivery.primary?.url ?? delivery.audio?.[0]?.url;
      return streamUrl
        ? Effect.succeed(streamUrl)
        : Effect.fail(
            new PlaybackUnavailable({
              message: "Radio Garden did not return a playable stream URL",
              source: "radio-garden",
            })
          );
    })
  );
}

export function searchCachedRadioGarden(cache: MetadataCache, query: string) {
  return cached({
    cache,
    key: ["radio-garden", "search", query],
    retrieve: RadioGarden.RadioGarden.use((radioGarden) =>
      radioGarden.search(query)
    ).pipe(Effect.map((page) => page.items.map(mapRadioGardenSearchMedia))),
    ttl: DIRECTORY_SEARCH_TTL,
  });
}

export const getCachedRadioGardenItem = Effect.fnUntraced(function* (
  cache: MetadataCache,
  channelId: string
) {
  const result = yield* cached({
    cache,
    key: ["radio-garden", "station", channelId],
    retrieve: RadioGarden.RadioGarden.use((radioGarden) =>
      radioGarden.get(channelId)
    ).pipe(
      Effect.map((media): CachedRadioGardenMetadataResult => ({
        metadata: mapRadioGardenMetadata(media),
        success: true,
      }))
    ),
    shouldCache: (value) => value.success,
    ttl: STATION_METADATA_TTL,
  });
  return result.success
    ? { ...result, streamUrl: yield* resolveRadioGardenStreamUrl(channelId) }
    : result;
});
