import { canRouteThroughWebAudio } from "@avoid.quest/media/playback";
import { Session, SourceRequestConfig } from "@avoid.quest/sources";
import type {
  MediaDelivery,
  SourceError,
  SourceItem,
  SourceServices,
  StreamFormat,
} from "@avoid.quest/sources";
import {
  parseYouTubeUrl,
  YouTube,
  youtubeCanonicalPlaylistUrl,
  youtubeCanonicalVideoUrl,
} from "@avoid.quest/sources/youtube";
import type { YouTubeInstance } from "@avoid.quest/sources/youtube";
import { Effect, Result } from "effect";
import { FetchHttpClient } from "effect/http";

import type {
  YouTubeMetadata,
  YouTubeSearchFilter,
  YouTubeSearchResult,
  YouTubeTrackInfo,
} from "@/lib/platform-types";
import { isWebAudioCapableFormat } from "@/lib/platform-url-policy";
import { runtime } from "@/lib/runtime";

export type YouTubeProviderKind = "invidious" | "piped";

export type YouTubeProviderErrorCode =
  | "http"
  | "invalid-response"
  | "media-unplayable"
  | "network-or-cors"
  | "not-found"
  | "timeout"
  | "unsupported";

export type CuratedYouTubeProvider = {
  baseUrl: string;
  id: string;
  kind: YouTubeProviderKind;
  mediaRedirectOrigins?: readonly string[];
};

export type YouTubeItemResult = {
  success: true;
  metadata: YouTubeMetadata;
  streamUrl: string;
};

export type YouTubeClient = {
  providers: readonly Pick<CuratedYouTubeProvider, "id" | "kind">[];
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

export type YouTubeClientFetch = (
  input: string | URL | Request,
  init?: RequestInit
) => Promise<Response>;

type YouTubeClientOptions = {
  fetchImpl?: YouTubeClientFetch;
  operationTimeoutMs?: number;
  timeoutMs?: number;
  verifyMedia?: boolean;
};

const CURATED_PROVIDER_IDS: Readonly<Record<string, string>> = {
  "https://api.piped.private.coffee": "piped-private-coffee",
  "https://invidious.ducks.party": "invidious-ducks",
  "https://invidious.nikkosphere.com": "invidious-nikkosphere",
  "https://pipedapi.ducks.party": "piped-ducks",
  "https://y.com.sb": "invidious-y-com-sb",
  "https://yt.chocolatemoo53.com": "invidious-chocolatemoo",
};

function fromYouTubeInstance(
  instance: YouTubeInstance
): CuratedYouTubeProvider {
  const parsed = new URL(instance.url);
  const mediaRedirectOrigins = instance.proxyHosts?.length
    ? [parsed.origin, ...instance.proxyHosts.map((host) => `https://${host}`)]
    : undefined;
  return {
    baseUrl: instance.url,
    id:
      CURATED_PROVIDER_IDS[instance.url] ??
      `${instance.kind}-${parsed.hostname}`,
    kind: instance.kind,
    ...(mediaRedirectOrigins ? { mediaRedirectOrigins } : {}),
  };
}

/** Fails a search only after 8 s, longer than a provider's whole deadline. */
const SLOWEST_SERVER_URL = "https://api.piped.private.coffee";

// See YOUTUBE_PROVIDER_RESEARCH.md.
export const CURATED_YOUTUBE_PROVIDERS: readonly CuratedYouTubeProvider[] = [
  ...YouTube.DEFAULT_SERVERS.filter(({ url }) => url !== SLOWEST_SERVER_URL),
  ...YouTube.DEFAULT_SERVERS.filter(({ url }) => url === SLOWEST_SERVER_URL),
].map(fromYouTubeInstance);

// @effect-diagnostics-next-line extendsNativeError:off -- Promise-boundary YouTube provider pool error outside Effect
export class YouTubeProviderUnavailableError extends Error {
  constructor() {
    super("No playback-capable public YouTube provider is currently available");
    this.name = "YouTubeProviderUnavailableError";
  }
}

// @effect-diagnostics-next-line extendsNativeError:off -- Promise-boundary YouTube provider error outside Effect
export class YouTubeProviderError extends Error {
  readonly code: YouTubeProviderErrorCode;
  readonly kind: YouTubeProviderKind;
  readonly providerId: string;
  readonly status?: number;

  constructor(
    message: string,
    options: {
      cause?: unknown;
      code: YouTubeProviderErrorCode;
      kind: YouTubeProviderKind;
      providerId: string;
      status?: number;
    }
  ) {
    super(message, { cause: options.cause });
    this.name = "YouTubeProviderError";
    this.code = options.code;
    this.kind = options.kind;
    this.providerId = options.providerId;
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

  /**
   * None could be reached, so asking again soon may help. One that didn't
   * answer in time has made the listener wait long enough.
   */
  get isUnreachable(): boolean {
    return this.errors.every(({ code }) => code === "network-or-cors");
  }
}

const DEFAULT_PROVIDER_TIMEOUT_MS = 5000;
// Every provider gets its full attempt, plus time for pool overhead.
const POOL_OVERHEAD_MS = 5000;
const YOUTUBE_PREFIX = "youtube:";

type DeadlineSignal = {
  cleanup: () => void;
  didTimeOut: () => boolean;
  signal: AbortSignal;
};

function createDeadlineSignal(
  parentSignal: AbortSignal | undefined,
  timeoutMs: number,
  message: string
): DeadlineSignal {
  const controller = new AbortController();
  let timedOut = false;
  const abortFromParent = () => controller.abort(parentSignal?.reason);
  parentSignal?.addEventListener("abort", abortFromParent, { once: true });
  if (parentSignal?.aborted) {
    abortFromParent();
  }
  const timeout = setTimeout(() => {
    if (!controller.signal.aborted) {
      timedOut = true;
      controller.abort(new DOMException(message, "TimeoutError"));
    }
  }, timeoutMs);

  return {
    cleanup: () => {
      clearTimeout(timeout);
      parentSignal?.removeEventListener("abort", abortFromParent);
    },
    didTimeOut: () => timedOut,
    signal: controller.signal,
  };
}

async function withOperationDeadline<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  parentSignal: AbortSignal | undefined,
  timeoutMs: number
): Promise<T> {
  const deadline = createDeadlineSignal(
    parentSignal,
    timeoutMs,
    "YouTube provider pool timed out"
  );

  try {
    return await operation(deadline.signal);
  } catch (error) {
    if (deadline.didTimeOut()) {
      throw new Error("YouTube provider pool timed out", { cause: error });
    }
    throw error;
  } finally {
    deadline.cleanup();
  }
}

function toYouTubeInstance(provider: CuratedYouTubeProvider): YouTubeInstance {
  const proxyHosts = provider.mediaRedirectOrigins
    ?.map((origin) => {
      try {
        return new URL(origin).hostname;
      } catch {
        return null;
      }
    })
    .filter((host): host is string => host !== null);
  return {
    kind: provider.kind,
    ...(proxyHosts && proxyHosts.length > 0 ? { proxyHosts } : {}),
    url: provider.baseUrl,
  };
}

function createProviderApiFetch(
  fetchImpl: YouTubeClientFetch
): YouTubeClientFetch {
  return (input, init) =>
    fetchImpl(input, {
      ...init,
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
    });
}

function toProviderError(
  provider: CuratedYouTubeProvider,
  error: SourceError
): YouTubeProviderError {
  switch (error._tag) {
    case "Upstream": {
      return new YouTubeProviderError(error.message, {
        cause: error,
        code: "http",
        kind: provider.kind,
        providerId: provider.id,
        status: error.status,
      });
    }
    case "RateLimited": {
      return new YouTubeProviderError(error.message, {
        cause: error,
        code: "http",
        kind: provider.kind,
        providerId: provider.id,
        status: 429,
      });
    }
    case "Blocked": {
      return new YouTubeProviderError(error.message, {
        cause: error,
        code: "http",
        kind: provider.kind,
        providerId: provider.id,
        status: 403,
      });
    }
    case "NotFound": {
      return new YouTubeProviderError(error.message, {
        cause: error,
        code: "not-found",
        kind: provider.kind,
        providerId: provider.id,
        status: 404,
      });
    }
    case "NetworkError": {
      return new YouTubeProviderError(error.message, {
        cause: error,
        code: error.status === undefined ? "network-or-cors" : "http",
        kind: provider.kind,
        providerId: provider.id,
        status: error.status,
      });
    }
    case "SchemaDrift": {
      return new YouTubeProviderError(error.message, {
        cause: error,
        code: "invalid-response",
        kind: provider.kind,
        providerId: provider.id,
      });
    }
    case "PlaybackUnavailable": {
      return new YouTubeProviderError(error.message, {
        cause: error,
        code: "media-unplayable",
        kind: provider.kind,
        providerId: provider.id,
      });
    }
    default: {
      return new YouTubeProviderError(error.message, {
        cause: error,
        code: "unsupported",
        kind: provider.kind,
        providerId: provider.id,
      });
    }
  }
}

async function runProviderEffect<A>(
  provider: CuratedYouTubeProvider,
  effect: Effect.Effect<A, SourceError, SourceServices>,
  options: {
    fetchImpl: YouTubeClientFetch;
    signal: AbortSignal;
    timeoutMs: number;
  }
): Promise<A> {
  const result = await runtime.runPromise(
    effect.pipe(
      Effect.provideService(YouTube.Servers, [toYouTubeInstance(provider)]),
      Effect.provideService(SourceRequestConfig, {
        timeoutMs: options.timeoutMs,
      }),
      Effect.provideService(
        FetchHttpClient.Fetch,
        createProviderApiFetch(options.fetchImpl)
      ),
      // Each call gets its own Session: no response or token carries over.
      Effect.provide(Session.layer),
      Effect.result
    ),
    { signal: options.signal }
  );
  if (Result.isFailure(result)) {
    throw toProviderError(provider, result.failure);
  }
  return result.success;
}

function extractVideoId(id: string): string {
  return id.startsWith(YOUTUBE_PREFIX) ? id.slice(YOUTUBE_PREFIX.length) : id;
}

function selectWebAudioCandidateFormats(
  delivery: MediaDelivery
): readonly StreamFormat[] {
  const candidates: StreamFormat[] = [];
  const seen = new Set<string>();
  const add = (format: StreamFormat | undefined) => {
    if (!format || seen.has(format.url)) {
      return;
    }
    if (!isWebAudioCapableFormat(format)) {
      return;
    }
    seen.add(format.url);
    candidates.push(format);
  };
  add(delivery.primary);
  for (const format of delivery.audio ?? []) {
    add(format);
  }
  // What this browser can mix comes first: Safari gets only silence from WebM.
  return candidates.toSorted(
    (one, other) =>
      Number(canRouteThroughWebAudio(other)) -
      Number(canRouteThroughWebAudio(one))
  );
}

async function readFirstChunk(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  signal: AbortSignal
): ReturnType<ReadableStreamDefaultReader<Uint8Array>["read"]> {
  signal.throwIfAborted();
  let onAbort: (() => void) | undefined;
  const abortPromise = new Promise<never>((_resolve, reject) => {
    onAbort = () => {
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    const readPromise = reader.read();
    // Avoid unhandled rejection if abortPromise settles first and cancelling
    // the reader later rejects readPromise.
    readPromise.catch(() => undefined);
    return await Promise.race([readPromise, abortPromise]);
  } finally {
    if (onAbort) {
      signal.removeEventListener("abort", onAbort);
    }
  }
}

/** Null when the server refuses the media, undefined when it couldn't be asked. */
async function verifyMediaStreamUrl(
  provider: CuratedYouTubeProvider,
  url: string,
  fetchImpl: YouTubeClientFetch,
  signal: AbortSignal
): Promise<string | null | undefined> {
  const allowedRedirectOrigins = provider.mediaRedirectOrigins
    ? new Set(provider.mediaRedirectOrigins)
    : null;
  let response: Response | undefined;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    response = await fetchImpl(url, {
      cache: "no-store",
      credentials: "omit",
      headers: {
        Accept: "audio/*, application/octet-stream;q=0.8, */*;q=0.1",
        Range: "bytes=0-0",
      },
      method: "GET",
      redirect: allowedRedirectOrigins ? "follow" : "error",
      referrerPolicy: "no-referrer",
      signal,
    });
    if (response.status !== 200 && response.status !== 206) {
      return null;
    }
    const contentType =
      response.headers.get("content-type")?.toLowerCase() ?? "";
    if (
      contentType &&
      !contentType.startsWith("audio/") &&
      !contentType.startsWith("video/") &&
      !contentType.includes("octet-stream") &&
      !contentType.includes("mpegurl")
    ) {
      return null;
    }
    const finalUrl = response.url || url;
    if (allowedRedirectOrigins) {
      const { origin } = new URL(finalUrl);
      if (!allowedRedirectOrigins.has(origin)) {
        return null;
      }
    }
    if (!response.body) {
      return null;
    }
    reader = response.body.getReader();
    const { done, value } = await readFirstChunk(reader, signal);
    if (done || !value?.byteLength) {
      return null;
    }
    return finalUrl;
  } catch (error) {
    if (signal.aborted) {
      throw error;
    }
    return undefined;
  } finally {
    if (reader) {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    } else {
      await response?.body?.cancel().catch(() => undefined);
    }
  }
}

async function resolveProviderStreamUrl(
  provider: CuratedYouTubeProvider,
  videoId: string,
  options: {
    fetchImpl: YouTubeClientFetch;
    signal: AbortSignal;
    timeoutMs: number;
    verifyMedia: boolean;
  }
): Promise<string> {
  const delivery = await runProviderEffect(
    provider,
    YouTube.getMedia(videoId),
    options
  );
  const candidates = selectWebAudioCandidateFormats(delivery);
  if (candidates.length === 0) {
    throw new YouTubeProviderError(
      "YouTube provider returned no browser-playable audio stream",
      {
        code: "media-unplayable",
        kind: provider.kind,
        providerId: provider.id,
      }
    );
  }
  if (!options.verifyMedia) {
    return candidates[0].url;
  }
  let isRefused = false;
  for (const candidate of candidates) {
    options.signal.throwIfAborted();
    // biome-ignore lint/performance/noAwaitInLoops: verify candidates in priority order
    const verified = await verifyMediaStreamUrl(
      provider,
      candidate.url,
      options.fetchImpl,
      options.signal
    );
    if (verified) {
      return verified;
    }
    isRefused ||= verified === null;
  }
  throw new YouTubeProviderError(
    "YouTube audio stream failed browser CORS verification",
    {
      code: isRefused ? "media-unplayable" : "network-or-cors",
      kind: provider.kind,
      providerId: provider.id,
    }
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

async function runWithProviderFailover<T>(
  providers: readonly CuratedYouTubeProvider[],
  parentSignal: AbortSignal,
  timeoutMs: number,
  operation: (
    provider: CuratedYouTubeProvider,
    signal: AbortSignal
  ) => Promise<T>
): Promise<T> {
  const errors: YouTubeProviderError[] = [];
  for (const provider of providers) {
    parentSignal.throwIfAborted();
    const deadline = createDeadlineSignal(
      parentSignal,
      timeoutMs,
      "YouTube provider operation timed out"
    );
    try {
      // biome-ignore lint/performance/noAwaitInLoops: fail over strictly in curated provider order
      return await operation(provider, deadline.signal);
    } catch (error) {
      if (parentSignal.aborted) {
        throw parentSignal.reason ?? error;
      }
      if (deadline.didTimeOut()) {
        errors.push(
          new YouTubeProviderError("YouTube provider operation timed out", {
            cause: error,
            code: "timeout",
            kind: provider.kind,
            providerId: provider.id,
          })
        );
        continue;
      }
      if (error instanceof YouTubeProviderError) {
        errors.push(error);
        continue;
      }
      errors.push(
        new YouTubeProviderError(
          error instanceof Error ? error.message : "YouTube provider failed",
          {
            cause: error,
            code: "network-or-cors",
            kind: provider.kind,
            providerId: provider.id,
          }
        )
      );
    } finally {
      deadline.cleanup();
    }
  }
  throw new YouTubeProviderAggregateError(errors);
}

export function createCuratedYouTubeClient(
  providers: readonly CuratedYouTubeProvider[] = CURATED_YOUTUBE_PROVIDERS,
  options: YouTubeClientOptions = {}
): YouTubeClient {
  const {
    fetchImpl = fetch,
    timeoutMs = DEFAULT_PROVIDER_TIMEOUT_MS,
    operationTimeoutMs = providers.length * timeoutMs + POOL_OVERHEAD_MS,
    verifyMedia = true,
  } = options;
  if (!Number.isFinite(operationTimeoutMs) || operationTimeoutMs <= 0) {
    throw new TypeError("YouTube provider pool timeout is invalid");
  }
  if (providers.length === 0) {
    throw new YouTubeProviderUnavailableError();
  }

  return {
    providers: providers.map(({ id, kind }) => ({ id, kind })),
    resolveItem: (url, signal) =>
      withOperationDeadline(
        (operationSignal) => {
          const parsed = parseYouTubeUrl(url);
          if (!parsed || parsed.kind === "channel") {
            return Promise.reject(
              new Error(
                "Unsupported YouTube URL. Expected a video or playlist."
              )
            );
          }

          const loadPlaylistWithProvider = async (
            provider: CuratedYouTubeProvider,
            playlistId: string,
            playlistUrl: string,
            callOptions: {
              fetchImpl: YouTubeClientFetch;
              signal: AbortSignal;
              timeoutMs: number;
            }
          ): Promise<YouTubeItemResult> => {
            const item = await runProviderEffect(
              provider,
              YouTube.get(playlistUrl),
              callOptions
            );
            if (item.type !== "collection") {
              throw new YouTubeProviderError(
                "Expected YouTube playlist collection",
                {
                  code: "invalid-response",
                  kind: provider.kind,
                  providerId: provider.id,
                }
              );
            }
            const mediaItems = (item.items ?? []).filter(
              (entry) => entry.type === "media"
            );
            const [firstItem] = mediaItems;
            if (!firstItem) {
              throw new YouTubeProviderError(
                "YouTube playlist contains no tracks",
                {
                  code: "not-found",
                  kind: provider.kind,
                  providerId: provider.id,
                }
              );
            }
            const firstVideoId = extractVideoId(firstItem.id);
            const firstStreamUrl = await resolveProviderStreamUrl(
              provider,
              firstVideoId,
              { ...callOptions, verifyMedia }
            );
            const tracks: YouTubeTrackInfo[] = mediaItems.map(
              (entry, index) => {
                const vid = extractVideoId(entry.id);
                return {
                  ...(entry.durationSec === undefined
                    ? {}
                    : { duration: entry.durationSec }),
                  name: entry.title,
                  streamUrl: index === 0 ? firstStreamUrl : `yt:${vid}`,
                  ...(entry.images?.[0]?.url
                    ? { thumbnail: entry.images[0].url }
                    : {}),
                  videoId: vid,
                };
              }
            );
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
            };
          };

          return runWithProviderFailover(
            providers,
            operationSignal,
            timeoutMs,
            async (provider, providerSignal) => {
              const callOptions = {
                fetchImpl,
                signal: providerSignal,
                timeoutMs,
              };
              if (parsed.kind === "video") {
                const item = await runProviderEffect(
                  provider,
                  YouTube.get(parsed.url),
                  callOptions
                );
                const streamUrl = await resolveProviderStreamUrl(
                  provider,
                  parsed.videoId,
                  { ...callOptions, verifyMedia }
                );
                return mapVideoItem(item, parsed.videoId, streamUrl);
              }

              return await loadPlaylistWithProvider(
                provider,
                parsed.playlistId,
                parsed.url,
                callOptions
              );
            }
          );
        },
        signal,
        operationTimeoutMs
      ),

    resolveStream: (videoId, signal) =>
      withOperationDeadline(
        (operationSignal) =>
          runWithProviderFailover(
            providers,
            operationSignal,
            timeoutMs,
            (provider, providerSignal) =>
              resolveProviderStreamUrl(provider, videoId, {
                fetchImpl,
                signal: providerSignal,
                timeoutMs,
                verifyMedia,
              })
          ),
        signal,
        operationTimeoutMs
      ),

    search: (query, filter, signal) =>
      withOperationDeadline(
        (operationSignal) => {
          const kitFilter =
            (filter ?? "songs") === "songs" ? "music_songs" : "videos";
          const orderedProviders =
            kitFilter === "music_songs"
              ? [
                  ...providers.filter((p) => p.kind === "piped"),
                  ...providers.filter((p) => p.kind !== "piped"),
                ]
              : providers;

          return runWithProviderFailover(
            orderedProviders,
            operationSignal,
            timeoutMs,
            async (provider, providerSignal) => {
              const page = await runProviderEffect(
                provider,
                YouTube.search(query, {
                  filter: provider.kind === "piped" ? kitFilter : "videos",
                }),
                { fetchImpl, signal: providerSignal, timeoutMs }
              );
              return page.items.map((item) => ({
                author: item.creator?.name ?? "",
                ...(item.durationSec === undefined
                  ? {}
                  : { duration: item.durationSec }),
                ...(item.images?.[0]?.url
                  ? { thumbnail: item.images[0].url }
                  : {}),
                title: item.title,
                videoId: extractVideoId(item.id),
              }));
            }
          );
        },
        signal,
        operationTimeoutMs
      ),
  };
}

export function getYouTubeClient(): YouTubeClient {
  return createCuratedYouTubeClient();
}
