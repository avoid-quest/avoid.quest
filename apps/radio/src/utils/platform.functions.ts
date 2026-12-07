import {
  AppError,
  type AppErrorInit,
  type AppResult,
  runServerFn,
} from "@avoid.quest/error";
import {
  type Media,
  type MediaDelivery,
  runSourceEffect,
  type SourceError,
  type SourceItem,
  type StreamFormat,
} from "@avoid.quest/sources";
import { Bandcamp } from "@avoid.quest/sources/bandcamp";
import { Mixcloud } from "@avoid.quest/sources/mixcloud";
import {
  parseRadioGardenChannelId,
  RadioGarden,
} from "@avoid.quest/sources/radio-garden";
import { SoundCloud } from "@avoid.quest/sources/soundcloud";
import { parseSpotifyRef, Spotify } from "@avoid.quest/sources/spotify";
import { createServerFn } from "@tanstack/react-start";
import { Effect } from "effect";
import type { HttpClient } from "effect/http";
import { z } from "zod";
import { BANDCAMP_RELAY_BASE_URLS } from "@/lib/bandcamp-relays";
import { workerMetadataCache } from "@/lib/metadata/edge-cache";
import type {
  BandcampMetadata,
  BandcampTrackInfo,
  MixcloudMetadata,
  PlatformMetadata,
  PlatformStreamFormat,
  SoundCloudMetadata,
  SoundCloudTrackInfo,
  SpotifyMetadata,
  SpotifyTrackInfo,
} from "@/lib/platform-types";
import {
  getSpotifyTrackPlaceholder,
  isSpotifyPageUrl,
  isWebAudioCapableFormat,
  SPOTIFY_UNSUPPORTED_LINK_MESSAGE,
} from "@/lib/platform-url-policy";
import { getCachedRadioGardenItem } from "@/lib/stations/directory-cache";
import { rateLimitMiddleware } from "./middleware";
import { validateServerInput } from "./server-input";

const COLLECTION_TRACK_CONCURRENCY = 4;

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

type ServerPlatform =
  | "bandcamp"
  | "mixcloud"
  | "radiogarden"
  | "soundcloud"
  | "spotify";

function appErrorFromCause(
  cause: unknown,
  init: Omit<AppErrorInit, "cause">
): AppError {
  return new AppError({ ...init, cause });
}

function providerError(
  platform: ServerPlatform,
  message: string,
  options: {
    category?: AppErrorInit["category"];
    cause?: unknown;
    expected?: boolean;
    status?: number;
  } = {}
): AppError {
  const codes = {
    bandcamp: "BANDCAMP_ITEM_LOAD_FAILED",
    mixcloud: "MIXCLOUD_ITEM_LOAD_FAILED",
    radiogarden: "RADIO_GARDEN_ITEM_LOAD_FAILED",
    soundcloud: "SOUNDCLOUD_ITEM_LOAD_FAILED",
    spotify: "SPOTIFY_METADATA_LOAD_FAILED",
  } as const;

  return new AppError({
    category: options.category ?? "dependency",
    cause: options.cause,
    code: codes[platform],
    expected: options.expected ?? false,
    safeMessage: message,
    status: options.status ?? 500,
  });
}

function mapSourceErrorToAppError(
  platform: ServerPlatform,
  error: SourceError
): AppError {
  switch (error._tag) {
    case "InvalidInput":
      return providerError(platform, error.message, {
        category: "validation",
        cause: error,
        expected: true,
        status: 400,
      });
    case "NotFound":
      return providerError(platform, error.message, {
        category: "validation",
        cause: error,
        expected: true,
        status: 404,
      });
    case "Blocked":
      return providerError(platform, error.message, {
        category: error.reason === "ssrf" ? "security" : "dependency",
        cause: error,
        expected: false,
        status: error.reason === "ssrf" ? 403 : 502,
      });
    case "RateLimited":
      return providerError(platform, error.message, {
        category: "dependency",
        cause: error,
        expected: false,
        status: 429,
      });
    default:
      return providerError(platform, error.message, {
        category: "dependency",
        cause: error,
        expected: false,
        status: 502,
      });
  }
}

function runPlatformEffect<A>(
  platform: ServerPlatform,
  effect: Effect.Effect<A, SourceError, HttpClient.HttpClient>,
  options?: Parameters<typeof runSourceEffect>[1]
): Promise<A> {
  return runSourceEffect(
    effect.pipe(
      Effect.catchTags({
        Blocked: (e) => Effect.fail(mapSourceErrorToAppError(platform, e)),
        InvalidInput: (e) => Effect.fail(mapSourceErrorToAppError(platform, e)),
        NetworkError: (e) => Effect.fail(mapSourceErrorToAppError(platform, e)),
        NotFound: (e) => Effect.fail(mapSourceErrorToAppError(platform, e)),
        PlaybackUnavailable: (e) =>
          Effect.fail(mapSourceErrorToAppError(platform, e)),
        RateLimited: (e) => Effect.fail(mapSourceErrorToAppError(platform, e)),
        SchemaDrift: (e) => Effect.fail(mapSourceErrorToAppError(platform, e)),
        Upstream: (e) => Effect.fail(mapSourceErrorToAppError(platform, e)),
      })
    ),
    options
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

function mapBandcampCollectionItemType(
  kind: string
): BandcampMetadata["itemType"] {
  if (kind === "album") {
    return "album";
  }
  if (kind === "artist") {
    return "artist";
  }
  return "collection";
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

function toBandcampCollectionTrack(
  track: Media,
  index: number,
  chosen: { format: PlatformStreamFormat; url: string }
): BandcampTrackInfo {
  return {
    ...(track.durationSec === undefined ? {} : { duration: track.durationSec }),
    format: chosen.format,
    name: track.title,
    streamUrl: chosen.url,
    trackNumber:
      track.parent?.index === undefined ? index + 1 : track.parent.index + 1,
  };
}

const resolveBandcampEffect = Effect.fn("radio.resolveBandcamp")(function* (
  url: string
) {
  const item = yield* Bandcamp.get(url);
  if (item.type === "media") {
    const delivery = yield* Bandcamp.getMedia(item.url);
    const chosen = selectPreferredStream(delivery);
    if (!chosen) {
      return yield* Effect.fail(
        providerError("bandcamp", "Bandcamp track has no playable stream")
      );
    }
    return buildBandcampTrackMetadata(item, chosen);
  }

  const mediaItems = (item.items ?? []).filter(
    (entry): entry is Media => entry.type === "media"
  );
  if (mediaItems.length === 0) {
    return yield* Effect.fail(
      providerError("bandcamp", "Bandcamp collection has no playable tracks")
    );
  }

  const resolvedTracks = yield* Effect.forEach(
    mediaItems,
    (track, index) =>
      Bandcamp.getMedia(track.url).pipe(
        Effect.map((delivery): BandcampTrackInfo | null => {
          const chosen = selectPreferredStream(delivery);
          return chosen
            ? toBandcampCollectionTrack(track, index, chosen)
            : null;
        }),
        Effect.catch(() => Effect.succeed(null))
      ),
    { concurrency: COLLECTION_TRACK_CONCURRENCY }
  );

  const tracks = resolvedTracks.filter(
    (track): track is BandcampTrackInfo => track !== null
  );
  const [firstTrack] = tracks;
  if (!firstTrack) {
    return yield* Effect.fail(
      providerError(
        "bandcamp",
        "Bandcamp collection has no playable track streams"
      )
    );
  }

  const metadata: BandcampMetadata = {
    ...(item.creator?.name ? { artist: item.creator.name } : {}),
    ...(item.images?.[0]?.url ? { artwork: item.images[0].url } : {}),
    duration: tracks.reduce((sum, track) => sum + (track.duration ?? 0), 0),
    itemType: mapBandcampCollectionItemType(item.kind),
    name: item.title,
    platform: "bandcamp",
    streamUrl: firstTrack.streamUrl,
    trackCount: tracks.length,
    tracks,
    url: item.url,
  };
  return {
    format: firstTrack.format,
    metadata,
    streamUrl: firstTrack.streamUrl,
  } satisfies ResolvedPlatformItem;
});

function resolveBandcampItem(url: string): Promise<ResolvedPlatformItem> {
  return runSourceEffect(
    resolveBandcampEffect(url).pipe(
      Effect.catchTags({
        Blocked: (e) => Effect.fail(mapSourceErrorToAppError("bandcamp", e)),
        InvalidInput: (e) =>
          Effect.fail(mapSourceErrorToAppError("bandcamp", e)),
        NetworkError: (e) =>
          Effect.fail(mapSourceErrorToAppError("bandcamp", e)),
        NotFound: (e) => Effect.fail(mapSourceErrorToAppError("bandcamp", e)),
        PlaybackUnavailable: (e) =>
          Effect.fail(mapSourceErrorToAppError("bandcamp", e)),
        RateLimited: (e) =>
          Effect.fail(mapSourceErrorToAppError("bandcamp", e)),
        SchemaDrift: (e) =>
          Effect.fail(mapSourceErrorToAppError("bandcamp", e)),
        Upstream: (e) => Effect.fail(mapSourceErrorToAppError("bandcamp", e)),
      })
    ),
    { fetch: bandcampFetchWithRelayFallback }
  );
}

const resolveSoundCloudEffect = Effect.fn("radio.resolveSoundCloud")(function* (
  url: string
) {
  const item = yield* SoundCloud.get(url);
  if (item.type === "media") {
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
  }

  let mediaItems = (item.items ?? []).filter(
    (entry): entry is Media => entry.type === "media"
  );
  if (mediaItems.length === 0 && item.kind === "profile") {
    const page = yield* SoundCloud.list(item.url, {
      filter: "tracks",
      limit: 20,
    });
    mediaItems = page.items.filter(
      (entry): entry is Media => entry.type === "media"
    );
  }
  if (mediaItems.length === 0) {
    return yield* Effect.fail(
      providerError(
        "soundcloud",
        "SoundCloud collection has no playable tracks"
      )
    );
  }

  const resolvedTracks = yield* Effect.forEach(
    mediaItems,
    (track) =>
      SoundCloud.getMedia(track.url, {
        protocols: ["hls", "progressive"],
      }).pipe(
        Effect.map((delivery): SoundCloudTrackInfo | null => {
          const chosen = selectPreferredStream(delivery, true);
          if (!chosen) {
            return null;
          }
          return {
            ...(track.durationSec === undefined
              ? {}
              : { duration: track.durationSec }),
            format: chosen.format,
            name: track.title,
            streamUrl: chosen.url,
          };
        }),
        Effect.catch(() => Effect.succeed(null))
      ),
    { concurrency: COLLECTION_TRACK_CONCURRENCY }
  );

  const tracks = resolvedTracks.filter(
    (track): track is SoundCloudTrackInfo => track !== null
  );
  const [firstTrack] = tracks;
  if (!firstTrack) {
    return yield* Effect.fail(
      providerError(
        "soundcloud",
        "SoundCloud collection has no playable track streams"
      )
    );
  }

  const metadata: SoundCloudMetadata = {
    ...(item.creator?.name ? { artist: item.creator.name } : {}),
    ...(item.images?.[0]?.url ? { artwork: item.images[0].url } : {}),
    duration: tracks.reduce((sum, track) => sum + (track.duration ?? 0), 0),
    itemType: item.kind === "profile" ? "user" : "playlist",
    name: item.title,
    platform: "soundcloud",
    streamUrl: firstTrack.streamUrl,
    trackCount: tracks.length,
    tracks,
    url: item.url,
  };
  return {
    format: firstTrack.format,
    metadata,
    streamUrl: firstTrack.streamUrl,
  } satisfies ResolvedPlatformItem;
});

function resolveSoundCloudItem(url: string): Promise<ResolvedPlatformItem> {
  return runSourceEffect(
    resolveSoundCloudEffect(url).pipe(
      Effect.catchTags({
        Blocked: (e) => Effect.fail(mapSourceErrorToAppError("soundcloud", e)),
        InvalidInput: (e) =>
          Effect.fail(mapSourceErrorToAppError("soundcloud", e)),
        NetworkError: (e) =>
          Effect.fail(mapSourceErrorToAppError("soundcloud", e)),
        NotFound: (e) => Effect.fail(mapSourceErrorToAppError("soundcloud", e)),
        PlaybackUnavailable: (e) =>
          Effect.fail(mapSourceErrorToAppError("soundcloud", e)),
        RateLimited: (e) =>
          Effect.fail(mapSourceErrorToAppError("soundcloud", e)),
        SchemaDrift: (e) =>
          Effect.fail(mapSourceErrorToAppError("soundcloud", e)),
        Upstream: (e) => Effect.fail(mapSourceErrorToAppError("soundcloud", e)),
      })
    )
  );
}

// HLS first: its URLs carry no signature, and older progressive files are
// served as audio/mpeg although they hold M4A.
const resolveMixcloudEffect = Effect.fn("radio.resolveMixcloud")(function* (
  url: string
) {
  const item = yield* Mixcloud.get(url);
  if (item.type !== "media") {
    return yield* Effect.fail(
      providerError("mixcloud", "Only Mixcloud show links are supported.", {
        category: "validation",
        expected: true,
        status: 400,
      })
    );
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

function resolveMixcloudItem(url: string): Promise<ResolvedPlatformItem> {
  return runSourceEffect(
    resolveMixcloudEffect(url).pipe(
      Effect.catchTags({
        Blocked: (e) => Effect.fail(mapSourceErrorToAppError("mixcloud", e)),
        InvalidInput: (e) =>
          Effect.fail(mapSourceErrorToAppError("mixcloud", e)),
        NetworkError: (e) =>
          Effect.fail(mapSourceErrorToAppError("mixcloud", e)),
        NotFound: (e) => Effect.fail(mapSourceErrorToAppError("mixcloud", e)),
        PlaybackUnavailable: (e) =>
          Effect.fail(mapSourceErrorToAppError("mixcloud", e)),
        RateLimited: (e) =>
          Effect.fail(mapSourceErrorToAppError("mixcloud", e)),
        SchemaDrift: (e) =>
          Effect.fail(mapSourceErrorToAppError("mixcloud", e)),
        Upstream: (e) => Effect.fail(mapSourceErrorToAppError("mixcloud", e)),
      })
    )
  );
}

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
    const result = await getCachedRadioGardenItem(
      workerMetadataCache,
      channelId
    );
    if (!result.success) {
      throw providerError(
        "radiogarden",
        result.error || "Failed to resolve Radio Garden item"
      );
    }
    return {
      metadata: result.metadata,
      streamUrl: result.streamUrl,
    };
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    throw providerError(
      "radiogarden",
      error instanceof Error && error.message
        ? error.message
        : "Failed to resolve Radio Garden item",
      { cause: error }
    );
  }
}

function resolvePlatformItem(url: string): Promise<ResolvedPlatformItem> {
  const trimmed = url.trim();
  const bandcamp = Bandcamp.parseUrl(trimmed);
  if (bandcamp) {
    return resolveBandcampItem(bandcamp.canonicalUrl);
  }

  const soundcloud = SoundCloud.parseUrl(trimmed);
  if (soundcloud) {
    return resolveSoundCloudItem(soundcloud.canonicalUrl);
  }

  const mixcloud = Mixcloud.parseUrl(trimmed);
  if (mixcloud) {
    return resolveMixcloudItem(mixcloud.canonicalUrl);
  }

  const radioGarden = RadioGarden.parseUrl(trimmed);
  if (radioGarden) {
    return resolveRadioGardenItem(radioGarden.canonicalUrl);
  }

  throw new AppError({
    category: "validation",
    code: "PLATFORM_UNSUPPORTED_URL",
    expected: true,
    safeMessage:
      "Unsupported server-side URL. Please enter a Bandcamp, SoundCloud, Mixcloud or Radio Garden URL.",
    status: 400,
  });
}

export const loadPlatformItem = createServerFn({ method: "POST" })
  .middleware([rateLimitMiddleware("load-platform-item")])
  .validator(validateServerInput(LoadPlatformItemSchema))
  .handler(
    ({ data }): Promise<LoadPlatformItemResponse> =>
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

          try {
            const streamUrl = new URL(item.streamUrl);
            if (
              streamUrl.protocol !== "http:" &&
              streamUrl.protocol !== "https:"
            ) {
              throw new TypeError("Unsupported stream URL protocol");
            }
          } catch (error) {
            throw appErrorFromCause(error, {
              category: "dependency",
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

  if (item.kind !== "album" && item.kind !== "playlist") {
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
    itemType: item.kind,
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
  .handler(
    ({ data }): Promise<LoadSpotifyMetadataResponse> =>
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
          const item = await runPlatformEffect(
            "spotify",
            Spotify.get(data.url)
          );
          return { metadata: mapSpotifyItemToMetadata(item) };
        },
      })
  );
