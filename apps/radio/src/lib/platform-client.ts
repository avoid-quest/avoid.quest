import { AppError, fromProblemError } from "@avoid.quest/error";
import {
  resolvePublicHostnameWithDoh,
  validatePublicHttpUrl,
  validateResolvedPublicHttpUrl,
} from "@avoid.quest/sources";
import type { PublicHostnameResolver } from "@avoid.quest/sources";
import { isMixcloudStreamUrl } from "@avoid.quest/sources/mixcloud";

import {
  DEFAULT_BROWSER_AUDIO_PROBE_TIMEOUT_MS,
  probeBrowserReadableAudio,
} from "@/lib/audio/playback/browser-audio-probe";
import type { BrowserAudioFetch } from "@/lib/audio/playback/browser-audio-probe";
import { EPISODE_RELAY_PATH } from "@/lib/episode-relay-path";
import type {
  BandcampSearchFilter,
  BandcampSearchResult,
  MixcloudSearchResult,
  OpenedList,
  PlatformMetadata,
  RadioGardenSearchResult,
  SoundCloudSearchResult,
  SourceListPage,
  SpotifyYouTubeSource,
  UnifiedSearchResult,
} from "@/lib/platform-types";
import {
  detectPlayablePlatformFromUrl,
  isPagePlatform,
  isSoundCloudCorsAllowedCdnHostname,
  validateBandcampCdnUrl,
  validateSoundCloudCdnUrl,
} from "@/lib/platform-url-policy";
import { resolveSpotifyItemStream } from "@/lib/spotify-mirror";

import { BANDCAMP_RELAY_BASE_URLS } from "./bandcamp-relays";

type BandcampRelayBaseUrl = (typeof BANDCAMP_RELAY_BASE_URLS)[number];

type BandcampRelaySelectionOptions = {
  fetchImpl?: BrowserAudioFetch;
  signal?: AbortSignal;
  timeoutMs?: number;
};

type PlatformItemPreparationOptions = {
  bandcampRelayBaseUrl?: BandcampRelayBaseUrl;
  fetchImpl?: BrowserAudioFetch;
  resolveHostname?: PublicHostnameResolver | false;
  signal?: AbortSignal;
  timeoutMs?: number;
};

const BANDCAMP_RELAY_PROBE_TIMEOUT_MS = 5000;

export type PlatformItem = {
  format?: "hls" | "progressive";
  metadata: PlatformMetadata;
  streamUrl: string;
};

export type RadioGardenSearchCandidate = RadioGardenSearchResult & {
  streamUrl: string;
};

function awaitWithSignal<T>(
  operation: () => Promise<T>,
  signal: AbortSignal | undefined
): Promise<T> {
  if (signal === undefined) {
    return operation();
  }
  signal.throwIfAborted();

  return new Promise<T>((resolve, reject) => {
    const cleanup = () => signal.removeEventListener("abort", handleAbort);
    const handleAbort = () => {
      cleanup();
      reject(signal.reason);
    };
    signal.addEventListener("abort", handleAbort, { once: true });
    let pending: Promise<T>;
    try {
      pending = operation();
    } catch (error) {
      cleanup();
      reject(error);
      return;
    }
    pending.then(
      (value) => {
        cleanup();
        resolve(value);
      },
      (error: unknown) => {
        cleanup();
        reject(error);
      }
    );
  });
}

function validateBandcampStreamUrl(streamUrl: string): string {
  const validated = validateBandcampCdnUrl(streamUrl);
  if (!validated.ok) {
    throw new Error("Bandcamp returned an unsafe media URL");
  }
  return validated.url;
}

function toBandcampRelayUrl(
  streamUrl: string,
  relayBaseUrl: BandcampRelayBaseUrl
): string {
  return relayBaseUrl + validateBandcampStreamUrl(streamUrl);
}

async function probeBandcampRelay(
  relayBaseUrl: BandcampRelayBaseUrl,
  streamUrl: string,
  fetchImpl: BrowserAudioFetch,
  signal: AbortSignal,
  timeoutMs: number
): Promise<boolean> {
  try {
    return await probeBrowserReadableAudio(relayBaseUrl + streamUrl, {
      accept: "audio/*, application/octet-stream;q=0.8, */*;q=0.1",
      fetchImpl,
      isPlayableResponse: async (response) => {
        const contentType =
          response.headers.get("content-type")?.toLowerCase() ?? "";
        const contentLength = response.headers.get("content-length");
        const ready =
          response.status === 206 &&
          contentType.startsWith("audio/") &&
          (contentLength === null || contentLength === "1");
        if (!ready || response.body === null) {
          return false;
        }

        const reader = response.body.getReader();
        try {
          let length = 0;
          while (length < 2) {
            // biome-ignore lint/performance/noAwaitInLoops: stop once a second byte disproves the one-byte range
            const { done, value } = await reader.read();
            if (done) {
              break;
            }
            length += value.byteLength;
          }
          return length === 1;
        } finally {
          await reader.cancel().catch(() => undefined);
          reader.releaseLock();
        }
      },
      signal,
      timeoutMs,
    });
  } catch {
    return false;
  }
}

export async function selectBandcampRelayBaseUrl(
  streamUrl: string,
  options: BandcampRelaySelectionOptions = {}
): Promise<BandcampRelayBaseUrl> {
  const validatedUrl = validateBandcampStreamUrl(streamUrl);
  const {
    fetchImpl = fetch,
    signal: parentSignal,
    timeoutMs = BANDCAMP_RELAY_PROBE_TIMEOUT_MS,
  } = options;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new TypeError("Bandcamp relay probe timeout is invalid");
  }
  parentSignal?.throwIfAborted();

  const controller = new AbortController();
  const abortFromParent = () => controller.abort(parentSignal?.reason);
  parentSignal?.addEventListener("abort", abortFromParent, { once: true });
  const timeout = setTimeout(
    () =>
      controller.abort(
        new DOMException("Bandcamp relay probe timed out", "TimeoutError")
      ),
    timeoutMs
  );
  const probes = BANDCAMP_RELAY_BASE_URLS.map((relayBaseUrl) =>
    probeBandcampRelay(
      relayBaseUrl,
      validatedUrl,
      fetchImpl,
      controller.signal,
      timeoutMs
    )
  );

  try {
    for (const [index, relayBaseUrl] of BANDCAMP_RELAY_BASE_URLS.entries()) {
      // biome-ignore lint/performance/noAwaitInLoops: preserve relay priority while probes run concurrently
      const ready = await probes[index];
      parentSignal?.throwIfAborted();
      if (ready) {
        return relayBaseUrl;
      }
    }
    throw new Error("No public Bandcamp relay is currently available");
  } finally {
    clearTimeout(timeout);
    controller.abort();
    parentSignal?.removeEventListener("abort", abortFromParent);
  }
}

function relayBandcampItem(
  item: PlatformItem,
  relayBaseUrl: BandcampRelayBaseUrl
): PlatformItem {
  if (item.metadata.platform !== "bandcamp") {
    return item;
  }

  return {
    ...item,
    metadata: {
      ...item.metadata,
      streamUrl:
        item.metadata.streamUrl === undefined
          ? undefined
          : toBandcampRelayUrl(item.metadata.streamUrl, relayBaseUrl),
      tracks: item.metadata.tracks?.map((track) => ({
        ...track,
        streamUrl: toBandcampRelayUrl(track.streamUrl, relayBaseUrl),
      })),
    },
    streamUrl: toBandcampRelayUrl(item.streamUrl, relayBaseUrl),
  };
}

function validateSoundCloudItem(item: PlatformItem): PlatformItem {
  if (item.metadata.platform !== "soundcloud") {
    return item;
  }

  const streamUrls = [
    item.streamUrl,
    ...(item.metadata.streamUrl === undefined ? [] : [item.metadata.streamUrl]),
    ...(item.metadata.tracks?.map((track) => track.streamUrl) ?? []),
  ];
  const hasUnsafeUrl = streamUrls.some((url) => {
    const validation = validateSoundCloudCdnUrl(url);
    return !(
      validation.ok &&
      isSoundCloudCorsAllowedCdnHostname(validation.parsed.hostname)
    );
  });
  if (hasUnsafeUrl) {
    throw new Error("SoundCloud returned an unsafe media URL");
  }
  return item;
}

function validateMixcloudItem(item: PlatformItem): PlatformItem {
  if (item.metadata.platform !== "mixcloud") {
    return item;
  }
  const streamUrls = [
    item.streamUrl,
    ...(item.metadata.streamUrl === undefined ? [] : [item.metadata.streamUrl]),
  ];
  if (streamUrls.some((url) => !isMixcloudStreamUrl(url))) {
    throw new Error("Mixcloud returned an unsafe media URL");
  }
  return item;
}

/** Radio's own relay, or the host that has the recording. */
function validateEpisode(item: PlatformItem): PlatformItem {
  const isPlayable =
    item.streamUrl.startsWith(`${EPISODE_RELAY_PATH}?`) ||
    (item.streamUrl.startsWith("https:") &&
      validatePublicHttpUrl(item.streamUrl).ok);
  if (!isPlayable) {
    throw new Error("A station returned an unsafe media URL");
  }
  return item;
}

async function validateRadioGardenItem(
  item: PlatformItem,
  fetchImpl: BrowserAudioFetch,
  resolveHostname: PublicHostnameResolver | false,
  signal: AbortSignal | undefined,
  timeoutMs: number
): Promise<PlatformItem> {
  const controller = new AbortController();
  const abort = () => controller.abort(signal?.reason);
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) {
    abort();
  }
  const timeout = setTimeout(
    () => controller.abort(new DOMException("Probe timed out", "TimeoutError")),
    timeoutMs
  );
  try {
    const validation = await awaitWithSignal(
      () =>
        validateResolvedPublicHttpUrl(item.streamUrl, {
          resolveHostname,
          signal: controller.signal,
        }),
      controller.signal
    );
    if (
      item.metadata.platform !== "radiogarden" ||
      !validation.ok ||
      validation.parsed.protocol !== "https:"
    ) {
      throw new Error("Radio Garden returned an unsafe media URL");
    }

    const playable = await probeBrowserReadableAudio(validation.url, {
      accept: "audio/*",
      fetchImpl,
      signal: controller.signal,
      timeoutMs,
    });
    if (!playable) {
      throw new Error("Radio Garden returned an unplayable media URL");
    }
    return item;
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof Error && error.message.startsWith("Radio Garden")) {
      throw error;
    }
    throw new Error("Radio Garden returned an unplayable media URL", {
      cause: error,
    });
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", abort);
  }
}

export async function preparePlatformItem(
  requestUrl: string,
  item: PlatformItem,
  {
    bandcampRelayBaseUrl = BANDCAMP_RELAY_BASE_URLS[0],
    fetchImpl = fetch,
    resolveHostname = resolvePublicHostnameWithDoh,
    signal,
    timeoutMs = DEFAULT_BROWSER_AUDIO_PROBE_TIMEOUT_MS,
  }: PlatformItemPreparationOptions = {}
): Promise<PlatformItem> {
  const platform = detectPlayablePlatformFromUrl(requestUrl);
  if (
    !(platform === "radiogarden" || isPagePlatform(platform)) ||
    item.metadata.platform !== platform
  ) {
    throw new Error("Platform returned mismatched metadata");
  }
  switch (platform) {
    case "bandcamp": {
      return relayBandcampItem(item, bandcampRelayBaseUrl);
    }
    case "mixcloud": {
      return validateMixcloudItem(item);
    }
    case "radio-shows": {
      return validateEpisode(item);
    }
    case "soundcloud": {
      return validateSoundCloudItem(item);
    }
    case "radiogarden": {
      return await validateRadioGardenItem(
        item,
        fetchImpl,
        resolveHostname,
        signal,
        timeoutMs
      );
    }
    default: {
      throw new Error("Platform returned mismatched metadata");
    }
  }
}

export async function resolvePlatformItem(
  url: string,
  signal?: AbortSignal
): Promise<PlatformItem> {
  signal?.throwIfAborted();
  const { loadPlatformItem } = await import("@/utils/platform.functions");
  signal?.throwIfAborted();
  const result = await awaitWithSignal(
    () => loadPlatformItem({ data: { url } }),
    signal
  );
  if (!result.ok) {
    throw fromProblemError(result.error);
  }
  const platform = detectPlayablePlatformFromUrl(url);
  const bandcampRelayBaseUrl =
    platform === "bandcamp" && result.data.metadata.platform === "bandcamp"
      ? await selectBandcampRelayBaseUrl(result.data.streamUrl, { signal })
      : undefined;
  return preparePlatformItem(url, result.data, {
    bandcampRelayBaseUrl,
    signal,
  });
}

async function loadSpotifyMetadata(url: string) {
  const { loadSpotifyMetadata: load } =
    await import("@/utils/platform.functions");
  const result = await load({ data: { url } });
  if (!result.ok) {
    throw fromProblemError(result.error);
  }
  return result.data.metadata;
}

type SpotifyItemDependencies = {
  loadMetadata?: typeof loadSpotifyMetadata;
  signal?: AbortSignal;
  youtube: SpotifyYouTubeSource;
};

/**
 * A Spotify link, played through the matching YouTube upload. Spotify's
 * metadata comes from the app server (its pages send no CORS headers); the
 * match runs here, on `youtube`, as the radio's YouTube links do. An album
 * or playlist matches its first playable track; the rest keep their
 * `spotify:track:<id>` placeholders until they play.
 */
export async function resolveSpotifyItem(
  url: string,
  {
    loadMetadata = loadSpotifyMetadata,
    signal,
    youtube,
  }: SpotifyItemDependencies
): Promise<PlatformItem> {
  signal?.throwIfAborted();
  const metadata = await awaitWithSignal(() => loadMetadata(url), signal);
  if (metadata.platform !== "spotify") {
    throw new Error("Platform returned mismatched metadata");
  }
  try {
    return await resolveSpotifyItemStream(metadata, { signal, youtube });
  } catch (cause) {
    signal?.throwIfAborted();
    throw new AppError({
      category: "dependency",
      cause,
      code: "SPOTIFY_MATCH_FAILED",
      safeMessage: "Couldn't get it from YouTube.",
    });
  }
}

export async function searchBandcamp(
  query: string,
  filter: BandcampSearchFilter = "",
  signal?: AbortSignal
): Promise<BandcampSearchResult[]> {
  const { bandcampSearch } = await import("@/utils/search.functions");
  const result = await bandcampSearch({ data: { filter, query }, signal });
  if (!result.ok) {
    throw fromProblemError(result.error);
  }
  return result.data.results;
}

export async function searchRadioGarden(
  query: string,
  signal?: AbortSignal
): Promise<RadioGardenSearchCandidate[]> {
  const { radioGardenSearch } = await import("@/utils/radio-garden.functions");
  const result = await radioGardenSearch({ data: { query }, signal });
  if (!result.ok) {
    throw fromProblemError(result.error);
  }
  return result.data.results;
}

export function prepareRadioGardenSearchCandidate(
  candidate: RadioGardenSearchCandidate,
  signal?: AbortSignal
): Promise<PlatformItem> {
  return preparePlatformItem(
    candidate.url,
    {
      metadata: {
        channelId: candidate.channelId,
        countryTitle: candidate.countryTitle,
        itemType: "channel",
        name: candidate.title,
        placeTitle: candidate.placeTitle,
        platform: "radiogarden",
        subtitle: candidate.subtitle,
        url: candidate.url,
        website: candidate.website,
      },
      streamUrl: candidate.streamUrl,
    },
    { signal }
  );
}

export async function resolveRadioGardenStream(
  channelId: string,
  canonicalUrl: string
): Promise<PlatformItem> {
  const { radioGardenStream } = await import("@/utils/radio-garden.functions");
  const result = await radioGardenStream({ data: { channelId } });
  if (!result.ok) {
    throw fromProblemError(result.error);
  }
  return preparePlatformItem(canonicalUrl, {
    metadata: {
      channelId,
      itemType: "channel",
      platform: "radiogarden",
      url: canonicalUrl,
    },
    streamUrl: result.data.streamUrl,
  });
}

export async function searchSoundCloud(
  query: string,
  signal?: AbortSignal
): Promise<SoundCloudSearchResult[]> {
  const { soundcloudSearch } = await import("@/utils/search.functions");
  const result = await soundcloudSearch({ data: { query }, signal });
  if (!result.ok) {
    throw fromProblemError(result.error);
  }
  return result.data.results;
}

export async function searchMixcloud(
  query: string,
  signal?: AbortSignal
): Promise<MixcloudSearchResult[]> {
  const { mixcloudSearch } = await import("@/utils/search.functions");
  const result = await mixcloudSearch({ data: { query }, signal });
  if (!result.ok) {
    throw fromProblemError(result.error);
  }
  return result.data.results;
}

export async function searchShows(
  query: string,
  signal?: AbortSignal
): Promise<UnifiedSearchResult[]> {
  const { showSearch } = await import("@/utils/search.functions");
  const result = await showSearch({ data: { query }, signal });
  if (!result.ok) {
    throw fromProblemError(result.error);
  }
  return result.data.results;
}

/** A list by its name, with the first page of what is in it. */
export async function openSourceList(
  url: string,
  signal?: AbortSignal
): Promise<OpenedList> {
  const { openSourceList: open } = await import("@/utils/platform.functions");
  const result = await open({ data: { url }, signal });
  if (!result.ok) {
    throw fromProblemError(result.error);
  }
  return result.data;
}

export async function readSourceList(
  url: string,
  cursor: string,
  signal?: AbortSignal
): Promise<SourceListPage> {
  const { readSourceList: read } = await import("@/utils/platform.functions");
  const result = await read({ data: { cursor, url }, signal });
  if (!result.ok) {
    throw fromProblemError(result.error);
  }
  return result.data;
}

/** The first page of each of these lists, or null for one that can't be read. */
export async function readSourceLists(
  urls: string[],
  signal?: AbortSignal
): Promise<(SourceListPage | null)[]> {
  const { readSourceLists: read } = await import("@/utils/platform.functions");
  const result = await read({ data: { urls }, signal });
  if (!result.ok) {
    throw fromProblemError(result.error);
  }
  return result.data;
}
