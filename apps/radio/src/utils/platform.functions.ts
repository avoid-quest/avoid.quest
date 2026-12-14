import { AppError } from "@avoid.quest/error";
import type { AppErrorInit } from "@avoid.quest/error";
import type {
  Media,
  MediaDelivery,
  SourceError,
  SourceItem,
  StreamFormat,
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
import { FetchHttpClient } from "effect/http";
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
import { runtime } from "@/lib/worker-runtime";

import { rateLimitMiddleware } from "./middleware";
import { failAs, validateServerInput } from "./server-input";

const COLLECTION_TRACK_CONCURRENCY = 4;

const LoadPlatformItemSchema = z.object({
  url: z
    .string()
    .min(1, "URL is required")
    .max(2048, "URL too long")
    .refine((val) => URL.canParse(val), { message: "Invalid URL format" }),
});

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
    case "InvalidInput": {
      return providerError(platform, error.message, {
        category: "validation",
        cause: error,
        expected: true,
        status: 400,
      });
    }
    case "NotFound": {
      return providerError(platform, error.message, {
        category: "validation",
        cause: error,
        expected: true,
        status: 404,
      });
    }
    case "Blocked": {
      return providerError(platform, error.message, {
        category: error.reason === "ssrf" ? "security" : "dependency",
        cause: error,
        expected: false,
        status: error.reason === "ssrf" ? 403 : 502,
      });
    }
    case "RateLimited": {
      return providerError(platform, error.message, {
        category: "dependency",
        cause: error,
        expected: false,
        status: 429,
      });
    }
    default: {
      return providerError(platform, error.message, {
        category: "dependency",
        cause: error,
        expected: false,
        status: 502,
      });
    }
  }
}

/** Source failures become the platform's AppError; the app's own pass through. */
function asAppError(platform: ServerPlatform) {
  return Effect.mapError((error: SourceError | AppError) =>
    error instanceof AppError
      ? error
      : mapSourceErrorToAppError(platform, error)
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

/**
 * Bandcamp occasionally challenges Cloudflare Worker IPs; fall back to the
 * app's curated relay list when direct HTML fetches return 403/429.
 */
async function fetchWithRelayFallback(
  input: string | URL | Request,
  init?: RequestInit
): Promise<Response> {
  const direct = await fetch(input, init);
  if (direct.status !== 403 && direct.status !== 429) {
    return direct;
  }
  const parsed = URL.parse(input instanceof Request ? input.url : input);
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

const bandcampFetchWithRelayFallback = Object.assign(fetchWithRelayFallback, {
  preconnect: () => undefined,
});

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
  const bandcamp = yield* Bandcamp.Bandcamp;
  const item = yield* bandcamp.get(url);
  if (item.type === "media") {
    const delivery = yield* bandcamp.getMedia(item.url);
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
      bandcamp.getMedia(track.url).pipe(
        Effect.map((delivery): BandcampTrackInfo | null => {
          const chosen = selectPreferredStream(delivery);
          return chosen
            ? toBandcampCollectionTrack(track, index, chosen)
            : null;
        }),
        Effect.orElseSucceed(() => null)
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

const resolveSoundCloudEffect = Effect.fn("radio.resolveSoundCloud")(function* (
  url: string
) {
  const soundcloud = yield* SoundCloud.SoundCloud;
  const item = yield* soundcloud.get(url);
  if (item.type === "media") {
    const delivery = yield* soundcloud.getMedia(item.url, {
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
    const page = yield* soundcloud.list(item.url, {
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
      soundcloud
        .getMedia(track.url, {
          protocols: ["hls", "progressive"],
        })
        .pipe(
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
          Effect.orElseSucceed(() => null)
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

// HLS first: its URLs carry no signature, and older progressive files are
// served as audio/mpeg although they hold M4A.
const resolveMixcloudEffect = Effect.fn("radio.resolveMixcloud")(function* (
  url: string
) {
  const mixcloud = yield* Mixcloud.Mixcloud;
  const item = yield* mixcloud.get(url);
  if (item.type !== "media") {
    return yield* Effect.fail(
      providerError("mixcloud", "Only Mixcloud show links are supported.", {
        category: "validation",
        expected: true,
        status: 400,
      })
    );
  }
  const delivery = yield* mixcloud.getMedia(item.url, {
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

function resolveRadioGardenItem(url: string) {
  const channelId = parseRadioGardenChannelId(url);
  if (!channelId) {
    return Effect.fail(
      new AppError({
        category: "validation",
        code: "RADIO_GARDEN_CHANNEL_ID_MISSING",
        expected: true,
        safeMessage: "Could not extract Radio Garden channel ID from URL",
        status: 400,
      })
    );
  }
  return getCachedRadioGardenItem(workerMetadataCache, channelId).pipe(
    Effect.mapError((error) =>
      providerError(
        "radiogarden",
        error.message || "Failed to resolve Radio Garden item",
        { cause: error }
      )
    ),
    Effect.flatMap((result) =>
      result.success
        ? Effect.succeed({
            metadata: result.metadata,
            streamUrl: result.streamUrl,
          })
        : Effect.fail(
            providerError(
              "radiogarden",
              result.error || "Failed to resolve Radio Garden item"
            )
          )
    )
  );
}

const resolvePlatformItem = Effect.fnUntraced(function* (url: string) {
  const trimmed = url.trim();
  const bandcamp = Bandcamp.parseUrl(trimmed);
  if (bandcamp) {
    return yield* resolveBandcampEffect(bandcamp.canonicalUrl).pipe(
      Effect.provideService(
        FetchHttpClient.Fetch,
        bandcampFetchWithRelayFallback
      ),
      asAppError("bandcamp")
    );
  }

  const soundcloud = SoundCloud.parseUrl(trimmed);
  if (soundcloud) {
    return yield* resolveSoundCloudEffect(soundcloud.canonicalUrl).pipe(
      asAppError("soundcloud")
    );
  }

  const mixcloud = Mixcloud.parseUrl(trimmed);
  if (mixcloud) {
    return yield* resolveMixcloudEffect(mixcloud.canonicalUrl).pipe(
      asAppError("mixcloud")
    );
  }

  const radioGarden = RadioGarden.parseUrl(trimmed);
  if (radioGarden) {
    return yield* resolveRadioGardenItem(radioGarden.canonicalUrl);
  }

  return yield* Effect.fail(
    new AppError({
      category: "validation",
      code: "PLATFORM_UNSUPPORTED_URL",
      expected: true,
      safeMessage:
        "Unsupported server-side URL. Please enter a Bandcamp, SoundCloud, Mixcloud or Radio Garden URL.",
      status: 400,
    })
  );
});

export const loadPlatformItem = createServerFn({ method: "POST" })
  .middleware([rateLimitMiddleware("load-platform-item")])
  .validator(validateServerInput(LoadPlatformItemSchema))
  .handler(({ data }) =>
    runtime.runPromise(
      Effect.gen(function* () {
        const item: ResolvedPlatformItem = yield* resolvePlatformItem(data.url);
        if (!item.streamUrl.trim()) {
          return yield* Effect.fail(
            new AppError({
              category: "dependency",
              code: "PLATFORM_EMPTY_STREAM_URL",
              expected: false,
              safeMessage: "Platform returned no playable stream URL",
              status: 500,
            })
          );
        }
        const protocol = URL.parse(item.streamUrl)?.protocol;
        if (protocol !== "http:" && protocol !== "https:") {
          return yield* Effect.fail(
            new AppError({
              category: "dependency",
              code: "PLATFORM_INVALID_STREAM_URL",
              expected: false,
              safeMessage: "Platform returned an invalid stream URL",
              status: 500,
            })
          );
        }
        return item;
      }).pipe(
        failAs({
          category: "dependency",
          code: "PLATFORM_ITEM_LOAD_FAILED",
          expected: false,
          safeMessage: "Failed to load platform item",
          status: 500,
        })
      )
    )
  );

const LoadSpotifyMetadataSchema = z.object({
  url: z
    .string()
    .min(1, "URL is required")
    .max(2048, "URL too long")
    .refine(isSpotifyPageUrl, { message: "Not a Spotify link" }),
});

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

const mapSpotifyItemToMetadata = Effect.fnUntraced(function* (
  item: SourceItem
): Effect.fn.Return<SpotifyMetadata, AppError> {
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
    return yield* Effect.fail(
      new AppError({
        category: "validation",
        code: "SPOTIFY_UNSUPPORTED_URL",
        expected: true,
        safeMessage: SPOTIFY_UNSUPPORTED_LINK_MESSAGE,
        status: 400,
      })
    );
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
});

export const loadSpotifyMetadata = createServerFn({ method: "POST" })
  .middleware([rateLimitMiddleware("load-spotify-metadata")])
  .validator(validateServerInput(LoadSpotifyMetadataSchema))
  .handler(({ data }) =>
    runtime.runPromise(
      Spotify.Spotify.use((spotify) => spotify.get(data.url)).pipe(
        asAppError("spotify"),
        Effect.flatMap(mapSpotifyItemToMetadata),
        Effect.map((metadata) => ({ metadata })),
        failAs({
          category: "dependency",
          code: "SPOTIFY_METADATA_LOAD_FAILED",
          expected: false,
          safeMessage: "Failed to load Spotify item",
          status: 500,
        })
      )
    )
  );
