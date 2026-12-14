import type { SourceError, SourceItem } from "@avoid.quest/sources";
import {
  parseYouTubeUrl,
  YouTube,
  youtubeCanonicalPlaylistUrl,
  youtubeCanonicalVideoUrl,
} from "@avoid.quest/sources/youtube";
import { Effect } from "effect";

import type {
  YouTubeMetadata,
  YouTubeSearchFilter,
  YouTubeSearchResult,
  YouTubeTrackInfo,
} from "@/lib/platform-types";
import { isWebAudioCapableFormat } from "@/lib/platform-url-policy";
import { runtime } from "@/lib/runtime";

type YouTubeProviderErrorCode =
  | "http"
  | "invalid-response"
  | "media-unplayable"
  | "network-or-cors"
  | "not-found"
  | "timeout"
  | "unsupported";

export type YouTubeItemResult = {
  success: true;
  metadata: YouTubeMetadata;
  streamUrl: string;
};

export type YouTubeClient = {
  resolveItem: (
    url: string,
    signal?: AbortSignal
  ) => Promise<YouTubeItemResult>;
  resolveStream: (videoId: string, signal?: AbortSignal) => Promise<string>;
  search: (
    query: string,
    filter?: YouTubeSearchFilter,
    signal?: AbortSignal
  ) => Promise<YouTubeSearchResult[]>;
};

// @effect-diagnostics-next-line extendsNativeError:off -- Promise-boundary YouTube provider error outside Effect
export class YouTubeProviderError extends Error {
  readonly code: YouTubeProviderErrorCode;
  readonly status?: number;

  constructor(
    message: string,
    options: {
      cause?: unknown;
      code: YouTubeProviderErrorCode;
      status?: number;
    }
  ) {
    super(message, { cause: options.cause });
    this.name = "YouTubeProviderError";
    this.code = options.code;
    this.status = options.status;
  }
}

// @effect-diagnostics-next-line extendsNativeError:off -- Promise-boundary YouTube aggregate error outside Effect
export class YouTubeProviderAggregateError extends Error {
  readonly errors: readonly YouTubeProviderError[];

  constructor(errors: readonly YouTubeProviderError[]) {
    super("Every configured YouTube provider failed", {
      cause: errors.at(-1),
    });
    this.name = "YouTubeProviderAggregateError";
    this.errors = errors;
  }
}

// Each request has five seconds (lib/runtime.ts); the whole operation has thirty.
const OPERATION_TIMEOUT_MS = 30_000;
const YOUTUBE_PREFIX = "youtube:";

function toProviderError(error: SourceError): YouTubeProviderError {
  const options = { cause: error };
  switch (error._tag) {
    case "Upstream": {
      return new YouTubeProviderError(error.message, {
        ...options,
        code: "http",
        status: error.status,
      });
    }
    case "RateLimited": {
      return new YouTubeProviderError(error.message, {
        ...options,
        code: "http",
        status: 429,
      });
    }
    case "Blocked": {
      return new YouTubeProviderError(error.message, {
        ...options,
        code: "http",
        status: 403,
      });
    }
    case "NotFound": {
      return new YouTubeProviderError(error.message, {
        ...options,
        code: "not-found",
        status: 404,
      });
    }
    case "NetworkError": {
      return new YouTubeProviderError(error.message, {
        ...options,
        code: error.status === undefined ? "network-or-cors" : "http",
        status: error.status,
      });
    }
    case "SchemaDrift": {
      return new YouTubeProviderError(error.message, {
        ...options,
        code: "invalid-response",
      });
    }
    case "PlaybackUnavailable": {
      return new YouTubeProviderError(error.message, {
        ...options,
        code: "media-unplayable",
      });
    }
    default: {
      return new YouTubeProviderError(error.message, {
        ...options,
        code: "unsupported",
      });
    }
  }
}

/** `use` on Kit's instance pool: any failure is the pool's, and it has thirty seconds. */
function onPool<A>(
  use: (
    youtube: YouTube.YouTube["Service"]
  ) => Effect.Effect<A, SourceError | YouTubeProviderError>
): Effect.Effect<
  A,
  YouTubeProviderAggregateError | YouTubeProviderError,
  YouTube.YouTube
> {
  return YouTube.YouTube.use(use).pipe(
    Effect.mapError(
      (error) =>
        new YouTubeProviderAggregateError([
          error instanceof YouTubeProviderError
            ? error
            : toProviderError(error),
        ])
    ),
    Effect.timeoutOrElse({
      duration: OPERATION_TIMEOUT_MS,
      orElse: () =>
        Effect.fail(
          new YouTubeProviderError("YouTube provider pool timed out", {
            code: "timeout",
          })
        ),
    })
  );
}

function extractVideoId(id: string): string {
  return id.startsWith(YOUTUBE_PREFIX) ? id.slice(YOUTUBE_PREFIX.length) : id;
}

/** The first Web Audio format an instance serves that answers a one-byte probe. */
function playableStreamUrl(
  youtube: YouTube.YouTube["Service"],
  videoId: string
): Effect.Effect<string, SourceError | YouTubeProviderError> {
  return youtube
    .getMedia(videoId, { playable: isWebAudioCapableFormat })
    .pipe(
      Effect.flatMap(({ primary }) =>
        primary
          ? Effect.succeed(primary.url)
          : Effect.fail(
              new YouTubeProviderError(
                "YouTube provider returned no browser-playable audio stream",
                { code: "media-unplayable" }
              )
            )
      )
    );
}

function mapVideoItem(
  item: SourceItem,
  videoId: string,
  streamUrl: string
): YouTubeItemResult {
  const metadata: YouTubeMetadata = {
    ...(item.creator?.name ? { artist: item.creator.name } : {}),
    ...(item.images?.[0]?.url ? { artwork: item.images[0].url } : {}),
    ...(item.durationSec === undefined ? {} : { duration: item.durationSec }),
    itemType: "video",
    name: item.title,
    platform: "youtube",
    streamUrl,
    url: youtubeCanonicalVideoUrl(videoId),
    videoId,
  };
  return { metadata, streamUrl, success: true };
}

const loadPlaylist = Effect.fnUntraced(function* (
  youtube: YouTube.YouTube["Service"],
  playlistId: string,
  playlistUrl: string
) {
  const item = yield* youtube.get(playlistUrl);
  if (item.type !== "collection") {
    return yield* Effect.fail(
      new YouTubeProviderError("Expected YouTube playlist collection", {
        code: "invalid-response",
      })
    );
  }
  const mediaItems = (item.items ?? []).filter(
    (entry) => entry.type === "media"
  );
  const [firstItem] = mediaItems;
  if (!firstItem) {
    return yield* Effect.fail(
      new YouTubeProviderError("YouTube playlist contains no tracks", {
        code: "not-found",
      })
    );
  }
  const firstStreamUrl = yield* playableStreamUrl(
    youtube,
    extractVideoId(firstItem.id)
  );
  const tracks: YouTubeTrackInfo[] = mediaItems.map((entry, index) => {
    const videoId = extractVideoId(entry.id);
    return {
      ...(entry.durationSec === undefined
        ? {}
        : { duration: entry.durationSec }),
      name: entry.title,
      streamUrl: index === 0 ? firstStreamUrl : `yt:${videoId}`,
      ...(entry.images?.[0]?.url ? { thumbnail: entry.images[0].url } : {}),
      videoId,
    };
  });
  const metadata: YouTubeMetadata = {
    ...(item.creator?.name ? { artist: item.creator.name } : {}),
    ...(item.images?.[0]?.url ? { artwork: item.images[0].url } : {}),
    itemType: "playlist",
    name: item.title,
    platform: "youtube",
    playlistId,
    streamUrl: firstStreamUrl,
    trackCount: item.count ?? tracks.length,
    tracks,
    url: youtubeCanonicalPlaylistUrl(playlistId),
  };
  return {
    metadata,
    streamUrl: firstStreamUrl,
    success: true,
  } satisfies YouTubeItemResult;
});

type YouTubeLink = Extract<
  NonNullable<ReturnType<typeof parseYouTubeUrl>>,
  { readonly kind: "playlist" | "video" }
>;

export function resolveYouTubeItem(link: YouTubeLink) {
  return onPool((youtube) =>
    link.kind === "video"
      ? Effect.zipWith(
          youtube.get(link.url),
          playableStreamUrl(youtube, link.videoId),
          (item, streamUrl) => mapVideoItem(item, link.videoId, streamUrl)
        )
      : loadPlaylist(youtube, link.playlistId, link.url)
  );
}

export function resolveYouTubeStream(videoId: string) {
  return onPool((youtube) => playableStreamUrl(youtube, videoId));
}

export function searchYouTube(query: string, filter?: YouTubeSearchFilter) {
  return onPool((youtube) =>
    youtube
      .search(query, {
        filter: (filter ?? "songs") === "songs" ? "music_songs" : "videos",
      })
      .pipe(
        Effect.map((page) =>
          page.items.map((item): YouTubeSearchResult => ({
            author: item.creator?.name ?? "",
            ...(item.durationSec === undefined
              ? {}
              : { duration: item.durationSec }),
            ...(item.images?.[0]?.url ? { thumbnail: item.images[0].url } : {}),
            title: item.title,
            videoId: extractVideoId(item.id),
          }))
        )
      )
  );
}

/** Runs on the browser runtime; the caller's abort rejects with its reason. */
async function run<A, E>(
  effect: Effect.Effect<A, E, YouTube.YouTube>,
  signal: AbortSignal | undefined
): Promise<A> {
  try {
    return await runtime.runPromise(effect, { signal });
  } catch (error) {
    signal?.throwIfAborted();
    throw error;
  }
}

const client: YouTubeClient = {
  resolveItem: (url, signal) => {
    const link = parseYouTubeUrl(url);
    return link && link.kind !== "channel"
      ? run(resolveYouTubeItem(link), signal)
      : Promise.reject(
          new Error("Unsupported YouTube URL. Expected a video or playlist.")
        );
  },
  resolveStream: (videoId, signal) =>
    run(resolveYouTubeStream(videoId), signal),
  search: (query, filter, signal) => run(searchYouTube(query, filter), signal),
};

export function getYouTubeClient(): YouTubeClient {
  return client;
}
