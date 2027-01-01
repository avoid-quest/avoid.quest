/**
 * Platform Stream Refresh
 *
 * YouTube, SoundCloud, Bandcamp, Mixcloud and Spotify (a YouTube mirror)
 * stream URLs expire, and so do those of a station's episodes. The player then
 * asks the platform for a fresh one, and goes on where it was.
 *
 * A YouTube track in a playlist is stored as `yt:<videoId>`, a Spotify album
 * or playlist track as `spotify:track:<id>`, and one of a long list, such as a
 * show, as `page:<url>`, until it plays, so the next track, or a first pick,
 * resolves through the same port.
 */

import { Effect, Schema } from "effect";

import type { Radio } from "@/lib/audio";
import { inferStreamFormat } from "@/lib/audio/playback/stream-format";
import { validatePlaybackStreamUrl } from "@/lib/audio/playback/url-validation";
import type {
  PlatformStreamResolution,
  PlatformStreamResolutionInput,
} from "@/lib/dj-platform-stream-port";
import { findTrackIndex } from "@/lib/external-url/metadata-helpers";
import { loadPlatforms } from "@/lib/later";
import { isSpotifyMetadata, isYouTubeMetadata } from "@/lib/platform-types";
import type {
  PlatformStreamFormat,
  SpotifyMetadata,
} from "@/lib/platform-types";
import {
  detectPlayablePlatformFromUrl,
  isPagePlatform,
  parsePageTrack,
  parseSpotifyTrackPlaceholder,
} from "@/lib/platform-url-policy";
import type { PagePlatform } from "@/lib/platform-url-policy";

export type StreamRefreshRequest = {
  /** What the listener reads when that fails. */
  failureMessage: string;
  resolution: PlatformStreamResolutionInput;
};

export type ResolvePlatformStream = (
  input: PlatformStreamResolutionInput
) => Promise<PlatformStreamResolution | null>;

/** Update only the unresolved occurrence being loaded, preserving its position. */
function withSpotifyTrackStream(
  metadata: SpotifyMetadata,
  spotifyId: string,
  resolved: PlatformStreamResolution
): SpotifyMetadata {
  if (metadata.itemType === "track") {
    return {
      ...metadata,
      streamUrl: resolved.streamUrl,
      youtubeVideoId: resolved.youtubeVideoId ?? metadata.youtubeVideoId,
    };
  }
  const index = findTrackIndex(metadata, `spotify:track:${spotifyId}`);
  if (index < 0) {
    return metadata;
  }
  return {
    ...metadata,
    currentTrackIndex: index,
    tracks: metadata.tracks?.map((track, trackIndex) =>
      trackIndex === index
        ? {
            ...track,
            streamUrl: resolved.streamUrl,
            youtubeVideoId: resolved.youtubeVideoId ?? track.youtubeVideoId,
          }
        : track
    ),
  };
}

/**
 * A Spotify radio's playing track renews from the YouTube upload it was
 * matched to, without matching again; one not matched yet is matched.
 */
function getSpotifyRefreshRequest(
  radio: Radio,
  metadata: SpotifyMetadata
): StreamRefreshRequest | null {
  const track =
    metadata.itemType === "track"
      ? metadata
      : metadata.tracks?.find((item) => item.streamUrl === radio.streamUrl);
  if (!track) {
    return null;
  }
  const failure = {
    failureMessage: "Couldn't find it on YouTube any more. Load it again.",
  };
  return track.youtubeVideoId
    ? {
        ...failure,
        resolution: {
          platform: "youtube",
          radio,
          videoId: track.youtubeVideoId,
        },
      }
    : {
        ...failure,
        resolution: {
          platform: "spotify",
          radio,
          spotifyId: track.spotifyId,
        },
      };
}

const PAGE_PLATFORM_NAMES = {
  bandcamp: "Bandcamp",
  mixcloud: "Mixcloud",
  "radio-shows": "The station",
  soundcloud: "SoundCloud",
} as const satisfies Record<PagePlatform, string>;

/** The platform request that renews `radio`'s stream, if it has one. */
export function getRefreshRequest(radio: Radio): StreamRefreshRequest | null {
  const metadata = radio.platformMetadata;
  if (isSpotifyMetadata(metadata)) {
    return getSpotifyRefreshRequest(radio, metadata);
  }
  const videoId = isYouTubeMetadata(metadata)
    ? (metadata.videoId ??
      metadata.tracks?.find((track) => track.streamUrl === radio.streamUrl)
        ?.videoId)
    : undefined;
  if (videoId) {
    return {
      failureMessage: "YouTube doesn't give it out any more. Load it again.",
      resolution: {
        platform: "youtube",
        radio,
        videoId,
      },
    };
  }
  const platform = metadata?.platform ?? null;
  if (!(metadata && isPagePlatform(platform))) {
    return null;
  }
  // A track with a page of its own is asked for by that one.
  const track =
    "tracks" in metadata
      ? metadata.tracks?.[findTrackIndex(metadata, radio.streamUrl)]
      : undefined;
  const page = track && "url" in track ? track.url : undefined;
  const canonicalUrl = (typeof page === "string" ? page : metadata.url).trim();
  if (!canonicalUrl) {
    return null;
  }
  return {
    failureMessage: `${PAGE_PLATFORM_NAMES[platform]} doesn't give it out any more. Load it again.`,
    resolution: { canonicalUrl, platform, radio },
  };
}

/** What resolves a lazy track, short of the radio. */
export type LazyTrackRequest =
  | { canonicalUrl: string; platform: PagePlatform }
  | { platform: "spotify"; spotifyId: string }
  | { platform: "youtube"; videoId: string };

/** What the listener reads when a lazy track doesn't get an address. */
export function lazyTrackFailure({ platform }: LazyTrackRequest): string {
  if (platform === "spotify") {
    return "Couldn't get it from YouTube.";
  }
  const name =
    platform === "youtube" ? "YouTube" : PAGE_PLATFORM_NAMES[platform];
  return `${name} doesn't give it out right now.`;
}

/** The request for a lazy `yt:`, `spotify:track:` or `page:` URL; null for any other. */
export function lazyTrackRequest(streamUrl: string): LazyTrackRequest | null {
  const page = parsePageTrack(streamUrl);
  if (page) {
    const platform = detectPlayablePlatformFromUrl(page);
    return isPagePlatform(platform) ? { canonicalUrl: page, platform } : null;
  }
  const spotifyId = parseSpotifyTrackPlaceholder(streamUrl);
  if (spotifyId) {
    return { platform: "spotify", spotifyId };
  }
  return streamUrl.startsWith("yt:")
    ? { platform: "youtube", videoId: streamUrl.slice(3) }
    : null;
}

/** No server of the platform could be reached, which may only be the listener's connection. */
export class PlatformUnreachableError extends Schema.TaggedError<PlatformUnreachableError>()(
  "PlatformUnreachableError",
  { cause: Schema.Unknown }
) {}

/** Loaded once a stream expires, or a song of a platform plays: it brings every platform's client. */
export const askPlatform = async (
  input: PlatformStreamResolutionInput,
  load: typeof loadPlatforms = loadPlatforms
): Promise<PlatformStreamResolution | null> => {
  const { resolveDjPlatformStreamUrl } = await load().catch(
    (cause: unknown) => {
      throw new PlatformUnreachableError({ cause });
    }
  );
  return resolveDjPlatformStreamUrl(input);
};

export const isUnreachable = Schema.is(PlatformUnreachableError);

/** The platform gave no address that plays, worded for the listener. */
export class StreamRefreshError extends Schema.TaggedError<StreamRefreshError>()(
  "StreamRefreshError",
  {
    cause: Schema.optional(Schema.Unknown),
    /** It couldn't be asked, so it may still have one. Otherwise the track is lost. */
    isUnanswered: Schema.Boolean,
    message: Schema.String,
  }
) {}

type TrackStream = { format?: PlatformStreamFormat; streamUrl: string };

function withTrackAt<TMetadata extends { tracks?: readonly TrackStream[] }>(
  metadata: TMetadata,
  index: number,
  stream: TrackStream
): TMetadata {
  return {
    ...metadata,
    tracks: metadata.tracks?.map((track, at) =>
      at === index ? { ...track, ...stream } : track
    ),
  };
}

/**
 * `radio` with the address of the track that was at `streamUrl` kept on that
 * track, so that it is still known as that one, and the next after it found.
 */
export function withTrackStream(
  radio: Radio,
  streamUrl: string,
  resolved: PlatformStreamResolution
): Radio {
  const metadata = radio.platformMetadata;
  const index = findTrackIndex(metadata, streamUrl);
  if (!(metadata && "tracks" in metadata && metadata.tracks) || index === -1) {
    return radio;
  }
  return {
    ...radio,
    platformMetadata: withTrackAt(metadata, index, {
      format: resolved.streamFormat,
      streamUrl: resolved.streamUrl,
    }),
  };
}

function withStream(
  radio: Radio,
  resolved: PlatformStreamResolution
): Radio | null {
  const validation = validatePlaybackStreamUrl(resolved.streamUrl);
  return validation.ok
    ? {
        ...radio,
        streamFormat: resolved.streamFormat,
        streamUrl: validation.normalizedUrl,
      }
    : null;
}

/**
 * Gives `radio` at a fresh address of its platform. Undefined for a live
 * stream or a file, which have only the one they came with.
 */
export function renewalOf(
  radio: Radio,
  resolveStream: ResolvePlatformStream = askPlatform
): Effect.Effect<Radio, StreamRefreshError> | undefined {
  const request = getRefreshRequest(radio);
  if (!request) {
    return undefined;
  }
  const failed = (cause?: unknown): StreamRefreshError =>
    new StreamRefreshError({
      cause,
      isUnanswered: isUnreachable(cause),
      message: request.failureMessage,
    });
  return Effect.tryPromise({
    catch: failed,
    try: (signal) => resolveStream({ ...request.resolution, signal }),
  }).pipe(
    Effect.flatMap((resolved) => {
      const renewed =
        resolved &&
        withStream(withTrackStream(radio, radio.streamUrl, resolved), resolved);
      return renewed ? Effect.succeed(renewed) : Effect.fail(failed());
    })
  );
}

/**
 * `radio` set to play `streamUrl`, one of its tracks: a `yt:`,
 * `spotify:track:` or `page:` track is resolved first and its URL (and a
 * Spotify track's match) kept on the track, so the next track after it is
 * found and an expired stream renews. Null when it can't be resolved or
 * played.
 */
export async function radioOnTrack(
  radio: Radio,
  streamUrl: string,
  resolveStream: ResolvePlatformStream
): Promise<Radio | null> {
  const metadata = radio.platformMetadata;
  const request = lazyTrackRequest(streamUrl);
  if (request) {
    const resolved = await resolveStream({ ...request, radio });
    if (!resolved) {
      return null;
    }
    if (request.platform !== "spotify") {
      return withStream(withTrackStream(radio, streamUrl, resolved), resolved);
    }
    return isSpotifyMetadata(metadata) && metadata.tracks
      ? withStream(
          {
            ...radio,
            platformMetadata: withSpotifyTrackStream(
              metadata,
              request.spotifyId,
              resolved
            ),
          },
          resolved
        )
      : null;
  }
  const track =
    metadata && "tracks" in metadata
      ? metadata.tracks?.find((item) => item.streamUrl === streamUrl)
      : undefined;
  return withStream(radio, {
    streamFormat:
      (track && "format" in track ? track.format : undefined) ??
      inferStreamFormat(streamUrl),
    streamUrl,
  });
}
