import {
  resolvePublicHostnameWithDoh,
  Session,
  SourceRequestConfig,
  validatePublicHttpUrl,
  validateResolvedPublicHttpUrl,
} from "@avoid.quest/sources";
import type { PublicHostnameResolver } from "@avoid.quest/sources";
import { RadioBrowser } from "@avoid.quest/sources/radio-browser";
import type { RadioBrowserMedia } from "@avoid.quest/sources/radio-browser";
import { RadioGarden } from "@avoid.quest/sources/radio-garden";
import type { RadioGardenMedia } from "@avoid.quest/sources/radio-garden";
import { Effect, Schema } from "effect";

import type {
  RadioBrowserStation,
  RadioGardenMetadata,
  RadioGardenSearchResult,
} from "@/lib/platform-types";
import { runtime } from "@/lib/worker-runtime";

/** Each asks DNS two questions, and a Worker waits for six answers at a time. */
const ADDRESS_CHECK_CONCURRENCY = 3;
const SEARCH_TTL_MS = 10 * 60_000;
const STATION_TTL_MS = 24 * 60 * 60_000;

const RadioBrowserStations = Schema.Array(
  Schema.Struct({
    bitrate: Schema.Number,
    codec: Schema.String,
    country: Schema.String,
    favicon: Schema.String,
    hls: Schema.Boolean,
    homepage: Schema.String,
    lastCheckOk: Schema.Boolean,
    lastCheckTime: Schema.String,
    name: Schema.String,
    state: Schema.String,
    stationUuid: Schema.String,
    tags: Schema.mutable(Schema.Array(Schema.String)),
    url: Schema.String,
    urlResolved: Schema.String,
  })
);

const RadioGardenChannel = Schema.Struct({
  channelId: Schema.String,
  countryTitle: Schema.optionalKey(Schema.String),
  name: Schema.String,
  placeTitle: Schema.optionalKey(Schema.String),
  subtitle: Schema.optionalKey(Schema.String),
  url: Schema.String,
  website: Schema.optionalKey(Schema.String),
});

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
const toSafeRadioBrowserStations = Effect.fnUntraced(function* (
  items: readonly RadioBrowserMedia[],
  resolveHostname: PublicHostnameResolver | false
) {
  const sharedResolver =
    resolveHostname === false ? false : shareLookups(resolveHostname);
  const urls = yield* Effect.forEach(
    items,
    ({ station }) =>
      // Rejects with the DNS failure itself, which is what gets reported.
      Effect.promise(() =>
        validatePublicHttpsStreamUrl(station.streamUrl, sharedResolver)
      ),
    { concurrency: ADDRESS_CHECK_CONCURRENCY }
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
});

export function searchCachedRadioBrowser(
  store: Session.StoreShape,
  query: string,
  limit: number,
  resolveHostname: PublicHostnameResolver | false = resolvePublicHostnameWithDoh
): Promise<readonly RadioBrowserStation[]> {
  const search = RadioBrowser.search(query, { httpsOnly: true, limit }).pipe(
    Effect.provideService(SourceRequestConfig, { cacheTtlMs: 0 }),
    Effect.flatMap(({ items }) =>
      toSafeRadioBrowserStations(items, resolveHostname)
    )
  );
  return runtime.runPromise(
    Session.remember({
      key: `radio-browser/search ${JSON.stringify([query, limit])}`,
      load: search,
      schema: RadioBrowserStations,
      // Asking again sooner brings no fresher address, not even a signed one:
      // the directory renews it when it checks the station, about once a day.
      until: (_stations, now) => now + SEARCH_TTL_MS,
    }).pipe(Effect.provideService(Session.Store, store))
  );
}

function toSearchResult({
  channel,
}: Pick<RadioGardenMedia, "channel">): RadioGardenSearchResult {
  return {
    channelId: channel.channelId,
    countryTitle: channel.countryTitle ?? "",
    placeTitle: channel.placeTitle ?? "",
    subtitle: channel.subtitle ?? "",
    title: channel.name,
    url: channel.url,
    ...(channel.website ? { website: channel.website } : {}),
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

export async function searchCachedRadioGarden(
  store: Session.StoreShape,
  query: string
): Promise<RadioGardenSearchResult[]> {
  const channels = await runtime.runPromise(
    Session.remember({
      key: `radio-garden/search ${query}`,
      load: Effect.map(RadioGarden.search(query), ({ items }) =>
        items.map(({ channel }) => channel)
      ),
      schema: Schema.Array(RadioGardenChannel),
      until: (_channels, now) => now + SEARCH_TTL_MS,
    }).pipe(Effect.provideService(Session.Store, store))
  );
  return channels.map((channel) => toSearchResult({ channel }));
}

export async function getCachedRadioGardenItem(
  store: Session.StoreShape,
  channelId: string
): Promise<{ metadata: RadioGardenMetadata; streamUrl: string }> {
  const channel = await runtime.runPromise(
    Session.remember({
      key: `radio-garden/channel ${channelId}`,
      load: Effect.map(
        RadioGarden.get(channelId),
        // The place's id has never been saved with a station.
        ({ channel: { placeId: _, ...facts } }) => facts
      ),
      schema: RadioGardenChannel,
      until: (_channel, now) => now + STATION_TTL_MS,
    }).pipe(Effect.provideService(Session.Store, store))
  );
  return {
    metadata: { ...channel, itemType: "channel", platform: "radiogarden" },
    streamUrl: await resolveRadioGardenStreamUrl(channelId),
  };
}
