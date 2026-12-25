import { AppError, runServerFn } from "@avoid.quest/error";
import type { AppErrorInit, AppResult } from "@avoid.quest/error";
import type {
  Media,
  MediaDelivery,
  SourceError,
  SourceItem,
  SourceServices,
  StreamFormat,
} from "@avoid.quest/sources";
import { Bandcamp } from "@avoid.quest/sources/bandcamp";
import { Mixcloud } from "@avoid.quest/sources/mixcloud";
import { Radio } from "@avoid.quest/sources/radio";
import { parseRadioGardenChannelId } from "@avoid.quest/sources/radio-garden";
import { SoundCloud } from "@avoid.quest/sources/soundcloud";
import { parseSpotifyRef, Spotify } from "@avoid.quest/sources/spotify";
import { createServerFn } from "@tanstack/react-start";
import { Effect, identity } from "effect";
import { FetchHttpClient } from "effect/http";
import { z } from "zod";

import { validatePlaybackStreamUrl } from "@/lib/audio/playback/url-validation";
import { BANDCAMP_RELAY_BASE_URLS } from "@/lib/bandcamp-relays";
import { edgeStore } from "@/lib/metadata/edge-store";
import { providerError, toPlatformError } from "@/lib/platform-source-error";
import type { ServerPlatform } from "@/lib/platform-source-error";
import { LISTS_AT_ONCE, PLATFORM_ITEM_IS_LIST } from "@/lib/platform-types";
import type {
  BandcampMetadata,
  MixcloudMetadata,
  OpenedList,
  PlatformMetadata,
  PlatformStreamFormat,
  RadioShowsMetadata,
  SoundCloudMetadata,
  SourceListPage,
  SpotifyMetadata,
  SpotifyTrackInfo,
} from "@/lib/platform-types";
import {
  detectPlayablePlatformFromUrl,
  getSpotifyTrackPlaceholder,
  isPagePlatform,
  isSpotifyPageUrl,
  isWebAudioCapableFormat,
  SPOTIFY_UNSUPPORTED_LINK_MESSAGE,
} from "@/lib/platform-url-policy";
import { openList, readEpisode, readList } from "@/lib/source-lists";
import { getCachedRadioGardenItem } from "@/lib/stations/directory-cache";
import { runtime } from "@/lib/worker-runtime";

import { rateLimitMiddleware } from "./middleware";
import { validateServerInput } from "./server-input";

const LoadPlatformItemSchema = z.object({
  url: z
    .string()
    .min(1, "URL is required")
    .max(2048, "URL too long")
    .refine((val) => URL.canParse(val), { message: "Invalid URL format" }),
});

export type LoadPlatformItemResponse = AppResult<{
  format?: PlatformStreamFormat;
  metadata: PlatformMetadata;
  streamUrl: string;
}>;

type ResolvedPlatformItem = {
  format?: PlatformStreamFormat;
  metadata: PlatformMetadata;
  streamUrl: string;
};

/** Maps a kit failure to the platform's AppError; AppErrors pass through. */
function failAsAppError(platform: ServerPlatform) {
  return Effect.mapError((error: SourceError | AppError) =>
    toPlatformError(platform, error)
  );
}

function selectPreferredStream(
  delivery: MediaDelivery,
  requireWebAudio = false
): { format: PlatformStreamFormat; url: string } | null {
  const formats: StreamFormat[] = [
    ...(delivery.primary ? [delivery.primary] : []),
    ...(delivery.audio ?? []),
  ];
  const filtered = requireWebAudio
    ? formats.filter(isWebAudioCapableFormat)
    : formats;
  const chosen = filtered[0] ?? formats[0];
  if (!chosen?.url) {
    return null;
  }
  return {
    format: chosen.protocol === "hls" ? "hls" : "progressive",
    url: chosen.url,
  };
}

function getFetchInputUrl(input: string | URL | Request): string {
  if (typeof input === "string") {
    return input;
  }
  if (input instanceof URL) {
    return input.href;
  }
  return input.url;
}

/**
 * Bandcamp occasionally challenges Cloudflare Worker IPs; fall back to the
 * app's curated relay list when direct HTML fetches return 403/429.
 */
async function bandcampFetchWithRelayFallback(
  input: string | URL | Request,
  init?: RequestInit
): Promise<Response> {
  const direct = await fetch(input, init);
  if (direct.status !== 403 && direct.status !== 429) {
    return direct;
  }
  const parsed = URL.parse(getFetchInputUrl(input));
  if (parsed?.protocol !== "https:") {
    return direct;
  }
  await direct.body?.cancel().catch(() => undefined);
  for (const relayBaseUrl of BANDCAMP_RELAY_BASE_URLS) {
    try {
      // biome-ignore lint/performance/noAwaitInLoops: try relays in priority order
      const relayed = await fetch(relayBaseUrl + parsed.href, init);
      if (relayed.ok) {
        return relayed;
      }
      await relayed.body?.cancel().catch(() => undefined);
    } catch {
      // Try next relay
    }
  }
  return direct;
}

function buildBandcampTrackMetadata(
  item: Media,
  chosen: { format: PlatformStreamFormat; url: string }
): ResolvedPlatformItem {
  const metadata: BandcampMetadata = {
    ...(item.parent?.title ? { albumName: item.parent.title } : {}),
    ...(item.creator?.name ? { artist: item.creator.name } : {}),
    ...(item.images?.[0]?.url ? { artwork: item.images[0].url } : {}),
    ...(item.durationSec === undefined ? {} : { duration: item.durationSec }),
    itemType: "track",
    name: item.title,
    platform: "bandcamp",
    streamUrl: chosen.url,
    ...(item.parent?.index === undefined
      ? {}
      : { trackNumber: item.parent.index + 1 }),
    url: item.url,
  };
  return {
    format: chosen.format,
    metadata,
    streamUrl: chosen.url,
  };
}

/**
 * For a list, which the page reads step by step (`readWholeList`): a short link
 * may lead to one. A tab with an older release, which would have all of it from
 * here at once, shows the message.
 */
const refuseList = Effect.failSync(
  () =>
    new AppError({
      category: "validation",
      code: PLATFORM_ITEM_IS_LIST,
      expected: true,
      safeMessage: "Reload Radio to load this one.",
      status: 409,
    })
);

const resolveRadioShowsEffect = Effect.fn("radio.resolveRadioShows")(function* (
  url: string
) {
  if (Radio.parseUrl(url)?.shape === "collection") {
    return yield* refuseList;
  }
  const { item, stream } = yield* readEpisode(url);
  const metadata: RadioShowsMetadata = {
    ...(item?.creator?.name ? { artist: item.creator.name } : {}),
    ...(item?.images?.[0]?.url ? { artwork: item.images[0].url } : {}),
    ...(item?.durationSec === undefined ? {} : { duration: item.durationSec }),
    itemType: "episode",
    ...(item ? { name: item.title } : {}),
    platform: "radio-shows",
    streamUrl: stream.url,
    url: item?.url ?? url,
  };
  return {
    format: stream.format,
    metadata,
    streamUrl: stream.url,
  } satisfies ResolvedPlatformItem;
});

const resolveBandcampEffect = Effect.fn("radio.resolveBandcamp")(function* (
  url: string
) {
  const item = yield* Bandcamp.get(url);
  if (item.type === "collection") {
    return yield* refuseList;
  }
  const chosen = selectPreferredStream(yield* Bandcamp.getMedia(item.url));
  if (!chosen) {
    return yield* Effect.fail(
      providerError("bandcamp", "Bandcamp track has no playable stream")
    );
  }
  return buildBandcampTrackMetadata(item, chosen);
});

const resolveSoundCloudEffect = Effect.fn("radio.resolveSoundCloud")(function* (
  url: string
) {
  const item = yield* SoundCloud.get(url);
  if (item.type === "collection") {
    return yield* refuseList;
  }
  const delivery = yield* SoundCloud.getMedia(item.url, {
    protocols: ["hls", "progressive"],
  });
  const chosen = selectPreferredStream(delivery, true);
  if (!chosen) {
    return yield* Effect.fail(
      providerError("soundcloud", "SoundCloud track has no playable stream")
    );
  }
  const metadata: SoundCloudMetadata = {
    ...(item.creator?.name ? { artist: item.creator.name } : {}),
    ...(item.images?.[0]?.url ? { artwork: item.images[0].url } : {}),
    ...(item.durationSec === undefined ? {} : { duration: item.durationSec }),
    itemType: "track",
    name: item.title,
    platform: "soundcloud",
    streamUrl: chosen.url,
    url: item.url,
  };
  return {
    format: chosen.format,
    metadata,
    streamUrl: chosen.url,
  } satisfies ResolvedPlatformItem;
});

// HLS first: it has 192 kbit/s where the progressive file has 64, its URLs carry
// no signature, and older files are served as audio/mpeg although they hold M4A.
const resolveMixcloudEffect = Effect.fn("radio.resolveMixcloud")(function* (
  url: string
) {
  const item = yield* Mixcloud.get(url);
  if (item.type === "collection") {
    return yield* refuseList;
  }
  const delivery = yield* Mixcloud.getMedia(item.url, {
    protocols: ["hls", "progressive"],
  });
  const chosen = selectPreferredStream(delivery, true);
  if (!chosen) {
    return yield* Effect.fail(
      providerError("mixcloud", "Mixcloud show has no playable stream")
    );
  }
  const metadata: MixcloudMetadata = {
    ...(item.creator?.name ? { artist: item.creator.name } : {}),
    ...(item.images?.[0]?.url ? { artwork: item.images[0].url } : {}),
    ...(item.durationSec === undefined ? {} : { duration: item.durationSec }),
    itemType: "show",
    name: item.title,
    platform: "mixcloud",
    streamUrl: chosen.url,
    url: item.url,
  };
  return {
    format: chosen.format,
    metadata,
    streamUrl: chosen.url,
  } satisfies ResolvedPlatformItem;
});

async function resolveRadioGardenItem(
  url: string
): Promise<ResolvedPlatformItem> {
  const channelId = parseRadioGardenChannelId(url);
  if (!channelId) {
    throw new AppError({
      category: "validation",
      code: "RADIO_GARDEN_CHANNEL_ID_MISSING",
      expected: true,
      safeMessage: "Could not extract Radio Garden channel ID from URL",
      status: 400,
    });
  }

  try {
    return await getCachedRadioGardenItem(edgeStore, channelId);
  } catch (error) {
    throw toPlatformError("radiogarden", error);
  }
}

/** Bandcamp's pages may have to come through a relay; the others never do. */
const runFor = <A>(
  platform: ServerPlatform,
  effect: Effect.Effect<A, SourceError | AppError, SourceServices>
): Promise<A> =>
  runtime.runPromise(
    effect.pipe(
      failAsAppError(platform),
      platform === "bandcamp"
        ? Effect.provideService(
            FetchHttpClient.Fetch,
            bandcampFetchWithRelayFallback
          )
        : identity
    )
  );

/** Goes by the same rule as the page, which refuses an answer from another platform. */
function resolvePlatformItem(link: string): Promise<ResolvedPlatformItem> {
  const url = link.trim();
  const platform = detectPlayablePlatformFromUrl(url);
  switch (platform) {
    case "bandcamp": {
      return runFor(platform, resolveBandcampEffect(url));
    }
    case "mixcloud": {
      return runFor(platform, resolveMixcloudEffect(url));
    }
    case "radio-shows": {
      return runFor(platform, resolveRadioShowsEffect(url));
    }
    case "radiogarden": {
      return resolveRadioGardenItem(url);
    }
    case "soundcloud": {
      return runFor(platform, resolveSoundCloudEffect(url));
    }
    default: {
      throw new AppError({
        category: "validation",
        code: "PLATFORM_UNSUPPORTED_URL",
        expected: true,
        safeMessage:
          "Unsupported server-side URL. Please enter a Bandcamp, SoundCloud, Mixcloud, Radio Garden or station URL.",
        status: 400,
      });
    }
  }
}

export const loadPlatformItem = createServerFn({ method: "POST" })
  .middleware([rateLimitMiddleware("load-platform-item")])
  .validator(validateServerInput(LoadPlatformItemSchema))
  .handler(({ data }): Promise<LoadPlatformItemResponse> =>
    runServerFn({
      fallback: {
        category: "dependency",
        code: "PLATFORM_ITEM_LOAD_FAILED",
        expected: false,
        safeMessage: "Failed to load platform item",
        status: 500,
      },
      operation: "loadPlatformItem",
      run: async () => {
        const item = await resolvePlatformItem(data.url);

        if (!item.streamUrl.trim()) {
          throw new AppError({
            category: "dependency",
            code: "PLATFORM_EMPTY_STREAM_URL",
            expected: false,
            safeMessage: "Platform returned no playable stream URL",
            status: 500,
          });
        }

        const address = validatePlaybackStreamUrl(item.streamUrl);
        if (!address.ok) {
          throw new AppError({
            category: "dependency",
            cause: new TypeError(address.reason),
            code: "PLATFORM_INVALID_STREAM_URL",
            expected: false,
            safeMessage: "Platform returned an invalid stream URL",
            status: 500,
          });
        }

        return item;
      },
    })
  );

const OpenListSchema = LoadPlatformItemSchema.extend({
  url: LoadPlatformItemSchema.shape.url.refine(
    (url) => {
      const platform = detectPlayablePlatformFromUrl(url);
      return platform === "spotify" || isPagePlatform(platform);
    },
    { message: "Radio can't open that link." }
  ),
});
const ReadListSchema = OpenListSchema.extend({
  cursor: z.string().min(1).max(1024),
});

const serverPlatformOf = (url: string): ServerPlatform => {
  const platform = detectPlayablePlatformFromUrl(url);
  return isPagePlatform(platform) ? platform : "spotify";
};
const LIST_FALLBACK = {
  category: "dependency",
  code: "SOURCE_LIST_LOAD_FAILED",
  expected: false,
  safeMessage: "Couldn't open it. Try again in a bit.",
  status: 500,
} as const satisfies Omit<AppErrorInit, "cause">;

/** A list by its name, with the first page of what is in it. */
export const openSourceList = createServerFn({ method: "POST" })
  .middleware([rateLimitMiddleware("open-source-list")])
  .validator(validateServerInput(OpenListSchema))
  .handler(({ data }): Promise<AppResult<OpenedList>> =>
    runServerFn({
      fallback: LIST_FALLBACK,
      operation: "openSourceList",
      run: () => runFor(serverPlatformOf(data.url), openList(data.url)),
    })
  );

/** The page of a list after the one that gave `cursor`. */
export const readSourceList = createServerFn({ method: "POST" })
  .middleware([rateLimitMiddleware("read-source-list")])
  .validator(validateServerInput(ReadListSchema))
  .handler(({ data }): Promise<AppResult<SourceListPage>> =>
    runServerFn({
      fallback: LIST_FALLBACK,
      operation: "readSourceList",
      run: () =>
        runFor(serverPlatformOf(data.url), readList(data.url, data.cursor)),
    })
  );

const ReadListsSchema = z.object({
  urls: z.array(LoadPlatformItemSchema.shape.url).min(1).max(LISTS_AT_ONCE),
});

/** The first page of each of these lists, or null for one that can't be read. */
export const readSourceLists = createServerFn({ method: "POST" })
  .middleware([rateLimitMiddleware("read-source-lists")])
  .validator(validateServerInput(ReadListsSchema))
  .handler(({ data }): Promise<AppResult<(SourceListPage | null)[]>> =>
    runServerFn({
      fallback: LIST_FALLBACK,
      operation: "readSourceLists",
      run: () =>
        Promise.all(
          data.urls.map((url) =>
            runFor(
              serverPlatformOf(url),
              readList(url).pipe(Effect.tapError(Effect.logWarning))
            ).catch(() => null)
          )
        ),
    })
  );

const LoadSpotifyMetadataSchema = z.object({
  url: z
    .string()
    .min(1, "URL is required")
    .max(2048, "URL too long")
    .refine(isSpotifyPageUrl, { message: "Not a Spotify link" }),
});

export type LoadSpotifyMetadataResponse = AppResult<{
  metadata: SpotifyMetadata;
}>;

function extractSpotifyId(id: string, url: string): string {
  const fromUrl = parseSpotifyRef(url)?.id;
  if (fromUrl) {
    return fromUrl;
  }
  return id.split(":").at(-1) ?? id;
}

function splitArtistNames(raw: string | undefined): string[] {
  if (!raw) {
    return [];
  }
  return raw
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * A Spotify track, album or playlist's metadata, short links resolved. Its
 * pages send no CORS headers, so this runs here; the browser then plays it
 * through the matching YouTube upload with its own YouTube client.
 */
function mapSpotifyTrackEntry(
  entry: Media,
  fallbackArtist: string | undefined
): SpotifyTrackInfo {
  const trackSpotifyId = extractSpotifyId(entry.id, entry.url);
  return {
    ...(entry.parent?.title ? { album: entry.parent.title } : {}),
    artist: entry.creator?.name ?? fallbackArtist ?? "",
    ...(entry.durationSec === undefined ? {} : { duration: entry.durationSec }),
    name: entry.title,
    spotifyId: trackSpotifyId,
    streamUrl: getSpotifyTrackPlaceholder(trackSpotifyId),
    ...(entry.images?.[0]?.url ? { thumbnail: entry.images[0].url } : {}),
    url: entry.url,
  };
}

function mapSpotifyItemToMetadata(item: SourceItem): SpotifyMetadata {
  if (item.type === "media") {
    const spotifyId = extractSpotifyId(item.id, item.url);
    const artist = item.creator?.name;
    const artists = splitArtistNames(artist);
    return {
      ...(item.parent?.title ? { album: item.parent.title } : {}),
      ...(artist ? { artist } : {}),
      ...(artists.length > 0 ? { artists } : {}),
      ...(item.images?.[0]?.url ? { artwork: item.images[0].url } : {}),
      ...(item.durationSec === undefined ? {} : { duration: item.durationSec }),
      itemType: "track",
      name: item.title,
      platform: "spotify",
      spotifyId,
      url: item.url,
    };
  }

  // An artist's page has their popular tracks, which play like a playlist.
  if (!["album", "artist", "playlist"].includes(item.kind)) {
    throw new AppError({
      category: "validation",
      code: "SPOTIFY_UNSUPPORTED_URL",
      expected: true,
      safeMessage: SPOTIFY_UNSUPPORTED_LINK_MESSAGE,
      status: 400,
    });
  }

  const spotifyId = extractSpotifyId(item.id, item.url);
  const tracks = (item.items ?? [])
    .filter((entry): entry is Media => entry.type === "media")
    .map((entry) => mapSpotifyTrackEntry(entry, item.creator?.name));

  return {
    ...(item.creator?.name ? { artist: item.creator.name } : {}),
    ...(item.images?.[0]?.url ? { artwork: item.images[0].url } : {}),
    duration: tracks.reduce((sum, track) => sum + (track.duration ?? 0), 0),
    itemType: item.kind === "album" ? "album" : "playlist",
    name: item.title,
    platform: "spotify",
    spotifyId,
    trackCount: item.count ?? tracks.length,
    tracks,
    url: item.url,
  };
}

export const loadSpotifyMetadata = createServerFn({ method: "POST" })
  .middleware([rateLimitMiddleware("load-spotify-metadata")])
  .validator(validateServerInput(LoadSpotifyMetadataSchema))
  .handler(({ data }): Promise<LoadSpotifyMetadataResponse> =>
    runServerFn({
      fallback: {
        category: "dependency",
        code: "SPOTIFY_METADATA_LOAD_FAILED",
        expected: false,
        safeMessage: "Failed to load Spotify item",
        status: 500,
      },
      operation: "loadSpotifyMetadata",
      run: async () => {
        const item = await runtime.runPromise(
          Spotify.get(data.url).pipe(failAsAppError("spotify"))
        );
        return { metadata: mapSpotifyItemToMetadata(item) };
      },
    })
  );
