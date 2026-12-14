import { AppError } from "@avoid.quest/error";
import {
  getFilenameFromUrl,
  isAudioUrl,
  isPlaylistUrl,
  parseHlsManifest,
  parsePlaylist,
  PublicDns,
  SourceRequestConfig,
  validatePublicHttpUrl,
} from "@avoid.quest/sources";
import type { ParsedPlaylist } from "@avoid.quest/sources";
import { Effect } from "effect";

import type {
  StaticAudioMetadata,
  StaticAudioTrack,
} from "@/lib/platform-types";
import { runtime } from "@/lib/runtime";

import { inferStreamFormat } from "./playback/stream-format.js";

const DEFAULT_TIMEOUT_MS = 8000;
const DEFAULT_MAX_RESPONSE_BYTES = 1024 * 1024;
const MAX_PLAYLIST_RESOURCES = 1000;
const BYTE_ORDER_MARK_PATTERN = /^\uFEFF/;
const HLS_DIRECTIVE_PATTERN = /^#EXT-X-/m;
const HTML_PATTERN = /^\s*(?:<!doctype\s+html|<html|<body)/i;
const PLAYLIST_CONTENT_TYPES = new Set([
  "",
  "application/octet-stream",
  "application/pls+xml",
  "application/vnd.apple.mpegurl",
  "application/x-mpegurl",
  "audio/m3u",
  "audio/mpegurl",
  "audio/x-mpegurl",
  "audio/x-scpls",
  "text/plain",
]);
const MIME_TYPES: Readonly<Record<string, string>> = {
  ".aac": "audio/aac",
  ".flac": "audio/flac",
  ".m4a": "audio/mp4",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".opus": "audio/ogg",
  ".wav": "audio/wav",
  ".webm": "audio/webm",
};

type FetchLike = (
  input: RequestInfo | URL,
  init?: RequestInit
) => Promise<Response>;

type ClientStaticAudioResolution = {
  format: "hls" | "progressive";
  metadata: StaticAudioMetadata;
  streamUrl: string;
};

type ClientStaticAudioResolverDependencies = {
  fetchImpl?: FetchLike;
  maxResponseBytes?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
};

// @effect-diagnostics-next-line extendsNativeError:off -- internal plain async playlist parser error outside Effect
class PlaylistError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "PlaylistError";
  }
}

export class ClientStaticAudioResolverError extends AppError {
  constructor(
    message: string,
    options?: ErrorOptions & { expected?: boolean; cancelled?: boolean }
  ) {
    const category = options?.expected ? "validation" : "dependency";
    super({
      category: options?.cancelled ? "cancellation" : category,
      cause: options?.cause,
      code: "STATIC_AUDIO_CLIENT_RESOLUTION_FAILED",
      expected: options?.expected ?? options?.cancelled ?? false,
      safeMessage: message,
    });
    this.name = "ClientStaticAudioResolverError";
  }
}

function parseUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch (error) {
    throw new ClientStaticAudioResolverError("Audio URL is invalid", {
      cause: error,
      expected: true,
    });
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ClientStaticAudioResolverError(
      "Audio URL must use HTTP or HTTPS",
      { expected: true }
    );
  }
  if (url.username || url.password) {
    throw new ClientStaticAudioResolverError(
      "Audio URL must not contain credentials",
      { expected: true }
    );
  }
  return url;
}

function extension(url: URL): string {
  const filename = url.pathname.slice(url.pathname.lastIndexOf("/") + 1);
  const dot = filename.lastIndexOf(".");
  return dot === -1 ? "" : filename.slice(dot).toLowerCase();
}

function trackMetadata(url: string, mimeType: string): StaticAudioMetadata {
  const displayName = getFilenameFromUrl(url) || "Unknown";
  return {
    displayName,
    duration: 0,
    fileName: displayName,
    fileSize: 0,
    isLocal: false,
    itemType: "track",
    mimeType,
    platform: "static-audio",
    streamUrl: url,
    url,
  };
}

function metadataFormat(
  metadata: StaticAudioMetadata
): ClientStaticAudioResolution["format"] {
  if (
    metadata.itemType === "track" &&
    metadata.mimeType === "application/vnd.apple.mpegurl"
  ) {
    return "hls";
  }
  return inferStreamFormat(metadata.streamUrl);
}

function playlistMetadata(
  url: string,
  playlist: ParsedPlaylist
): StaticAudioMetadata {
  const tracks: StaticAudioTrack[] = playlist.entries.map((entry) => ({
    duration: entry.durationSeconds,
    format: inferStreamFormat(entry.url),
    streamUrl: entry.url,
    title: entry.title || getFilenameFromUrl(entry.url) || "Unknown Track",
  }));
  const [firstTrack] = tracks;
  if (!firstTrack) {
    throw new PlaylistError("Playlist contains no tracks");
  }
  const displayName = getFilenameFromUrl(url) || "Unknown";
  return {
    displayName,
    duration: tracks.reduce((sum, track) => sum + (track.duration ?? 0), 0),
    fileName: displayName,
    fileSize: 0,
    isLocal: false,
    itemType: "playlist",
    mimeType: playlist.format === "pls" ? "audio/x-scpls" : "audio/x-mpegurl",
    platform: "static-audio",
    playlistFormat: playlist.format,
    playlistName: displayName,
    streamUrl: firstTrack.streamUrl,
    tracks,
    url,
  };
}

/** `url` checked by Kit's `PublicDns`: its host must resolve to public addresses. */
function validatePublicHost(url: string, signal: AbortSignal) {
  return runtime.runPromise(
    Effect.flatMap(Effect.service(PublicDns), (dns) => dns.validate(url)).pipe(
      // The resolver's budget, not the runtime's five seconds for YouTube.
      Effect.updateService(SourceRequestConfig, (config) => ({
        ...config,
        timeoutMs: DEFAULT_TIMEOUT_MS,
      }))
    ),
    { signal }
  );
}

async function validatePlaylistResourceUrl(
  value: string,
  signal: AbortSignal
): Promise<void> {
  let url: URL;
  try {
    url = new URL(value);
  } catch (error) {
    throw new PlaylistError("Playlist contains an invalid resource URL", {
      cause: error,
    });
  }
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username ||
    url.password
  ) {
    throw new PlaylistError("Playlist contains an unsafe resource URL");
  }
  if (!validatePublicHttpUrl(url.toString()).ok) {
    throw new PlaylistError("Playlist contains a private resource URL");
  }
  const validation = await validatePublicHost(url.toString(), signal);
  if (!validation.ok) {
    throw new PlaylistError("Playlist contains a private resource URL");
  }
}

async function validateResourceUrls(
  urls: readonly string[],
  signal: AbortSignal
): Promise<void> {
  if (urls.length > MAX_PLAYLIST_RESOURCES) {
    throw new PlaylistError("Playlist contains too many resources");
  }
  for (const url of urls) {
    await validatePlaylistResourceUrl(url, signal);
  }
}

async function parsePlaylistContent(
  content: string,
  upstreamUrl: string,
  expectedExtension: string,
  signal: AbortSignal
): Promise<StaticAudioMetadata> {
  const normalized = content.replace(BYTE_ORDER_MARK_PATTERN, "").trim();
  if (
    !normalized ||
    normalized.includes("\0") ||
    HTML_PATTERN.test(normalized)
  ) {
    throw new PlaylistError("Response is not a valid audio playlist");
  }

  if (HLS_DIRECTIVE_PATTERN.test(normalized)) {
    await validateResourceUrls(
      parseHlsManifest(normalized, upstreamUrl).uris,
      signal
    );
    return trackMetadata(upstreamUrl, "application/vnd.apple.mpegurl");
  }

  const playlist = parsePlaylist(normalized, upstreamUrl);
  if (expectedExtension === ".pls" && playlist.format !== "pls") {
    throw new PlaylistError("Response is not a valid PLS playlist");
  }
  await validateResourceUrls(
    playlist.entries.map((entry) => entry.url),
    signal
  );
  return playlistMetadata(upstreamUrl, playlist);
}

function validateContentType(response: Response): void {
  const contentType = response.headers
    .get("content-type")
    ?.split(";", 1)[0]
    ?.trim()
    .toLowerCase();
  if (!PLAYLIST_CONTENT_TYPES.has(contentType ?? "")) {
    throw new PlaylistError(
      `Unexpected playlist content type: ${contentType || "unknown"}`
    );
  }
}

async function readLimitedText(
  response: Response,
  maxResponseBytes: number
): Promise<string> {
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxResponseBytes) {
    throw new PlaylistError(`Playlist exceeds ${maxResponseBytes} bytes`);
  }

  const { body } = response;
  if (!body) {
    return "";
  }

  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytesRead = 0;
  let text = "";
  try {
    await body.pipeTo(
      new WritableStream<Uint8Array>({
        write(chunk) {
          bytesRead += chunk.byteLength;
          if (bytesRead > maxResponseBytes) {
            throw new PlaylistError(
              `Playlist exceeds ${maxResponseBytes} bytes`
            );
          }
          text += decoder.decode(chunk, { stream: true });
        },
      })
    );
    return text + decoder.decode();
  } catch (error) {
    if (error instanceof PlaylistError) {
      throw error;
    }
    throw new PlaylistError("Playlist response is not valid UTF-8 text", {
      cause: error,
    });
  }
}

function resolverError(
  error: unknown,
  timedOut: boolean,
  parentAborted: boolean
): ClientStaticAudioResolverError {
  // A deadline or the caller ends the step whatever it was doing.
  if (timedOut || parentAborted) {
    return new ClientStaticAudioResolverError(
      timedOut ? "Playlist request timed out" : "Playlist request was aborted",
      { cancelled: parentAborted && !timedOut, cause: error }
    );
  }
  if (error instanceof PlaylistError) {
    return new ClientStaticAudioResolverError(error.message, { cause: error });
  }
  return new ClientStaticAudioResolverError(
    error instanceof Error ? error.message : "Playlist request failed",
    { cause: error }
  );
}

/** One resolver step, bounded by `timeoutMs` and by the caller's `parentSignal`. */
async function withinDeadline<T>(
  step: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  parentSignal?: AbortSignal
): Promise<T> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = parentSignal
    ? AbortSignal.any([parentSignal, timeout])
    : timeout;
  try {
    signal.throwIfAborted();
    return await step(signal);
  } catch (error) {
    throw resolverError(error, timeout.aborted, parentSignal?.aborted ?? false);
  }
}

async function validateUpstreamHost(
  upstreamUrl: string,
  timeoutMs: number,
  parentSignal?: AbortSignal
): Promise<void> {
  const validation = await withinDeadline(
    (signal) => validatePublicHost(upstreamUrl, signal),
    timeoutMs,
    parentSignal
  );
  if (!validation.ok) {
    throw new ClientStaticAudioResolverError(
      "Audio URL must resolve to a public host",
      { expected: validation.reason !== "hostname-resolution-failed" }
    );
  }
}

function requestInit(signal: AbortSignal): RequestInit {
  return {
    cache: "no-store",
    credentials: "omit",
    headers: {
      Accept:
        "audio/x-mpegurl, audio/x-scpls, application/vnd.apple.mpegurl, text/plain;q=0.9",
    },
    redirect: "error",
    referrerPolicy: "no-referrer",
    signal,
  };
}

function resolvePlaylist(
  fetchImpl: FetchLike,
  upstreamUrl: string,
  expectedExtension: string,
  timeoutMs: number,
  maxResponseBytes: number,
  parentSignal?: AbortSignal
): Promise<StaticAudioMetadata> {
  return withinDeadline(
    async (signal) => {
      const response = await fetchImpl(upstreamUrl, requestInit(signal));
      if (!response.ok) {
        throw new PlaylistError(
          `Playlist request failed with status ${response.status}`
        );
      }
      validateContentType(response);
      return parsePlaylistContent(
        await readLimitedText(response, maxResponseBytes),
        upstreamUrl,
        expectedExtension,
        signal
      );
    },
    timeoutMs,
    parentSignal
  );
}

function probeDirectAudio(
  fetchImpl: FetchLike,
  upstreamUrl: string,
  timeoutMs: number,
  parentSignal?: AbortSignal
): Promise<void> {
  return withinDeadline(
    async (signal) => {
      const response = await fetchImpl(upstreamUrl, {
        ...requestInit(signal),
        headers: { Accept: "audio/*", Range: "bytes=0-0" },
        method: "GET",
      });
      if (!response.ok) {
        throw new PlaylistError(
          `Audio request failed with status ${response.status}`
        );
      }
      await response.body?.cancel();
    },
    timeoutMs,
    parentSignal
  );
}

function positiveLimit(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new ClientStaticAudioResolverError(`${label} must be positive`);
  }
  return value;
}

export async function resolveClientStaticAudio(
  value: string,
  dependencies: ClientStaticAudioResolverDependencies = {}
): Promise<ClientStaticAudioResolution> {
  const parsedUrl = parseUrl(value);
  const upstreamUrl = parsedUrl.toString();
  const expectedExtension = extension(parsedUrl);
  const audioUrl = isAudioUrl(upstreamUrl);
  const playlistUrl = isPlaylistUrl(upstreamUrl);

  if (!(audioUrl || playlistUrl)) {
    throw new ClientStaticAudioResolverError(
      "URL does not point to a supported audio file or playlist",
      { expected: true }
    );
  }
  if (!validatePublicHttpUrl(upstreamUrl).ok) {
    throw new ClientStaticAudioResolverError("Audio URL must be public", {
      expected: true,
    });
  }
  const timeoutMs = positiveLimit(
    dependencies.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    "Resolver timeout"
  );
  const fetchImpl = dependencies.fetchImpl ?? fetch;
  await validateUpstreamHost(upstreamUrl, timeoutMs, dependencies.signal);
  if (audioUrl) {
    await probeDirectAudio(
      fetchImpl,
      upstreamUrl,
      timeoutMs,
      dependencies.signal
    );
    const metadata = trackMetadata(
      upstreamUrl,
      MIME_TYPES[expectedExtension] ?? "audio/mpeg"
    );
    return {
      format: metadataFormat(metadata),
      metadata,
      streamUrl: upstreamUrl,
    };
  }

  const maxResponseBytes = positiveLimit(
    dependencies.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES,
    "Maximum response size"
  );
  const metadata = await resolvePlaylist(
    fetchImpl,
    upstreamUrl,
    expectedExtension,
    timeoutMs,
    maxResponseBytes,
    dependencies.signal
  );
  return {
    format: metadataFormat(metadata),
    metadata,
    streamUrl: metadata.streamUrl,
  };
}
