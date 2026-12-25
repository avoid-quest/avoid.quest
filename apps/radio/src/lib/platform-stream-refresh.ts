/**
 * Platform Stream Refresh
 *
 * YouTube, SoundCloud, Bandcamp, Mixcloud and Spotify (a YouTube mirror)
 * stream URLs expire. The player then asks the platform for a fresh one, and
 * goes on where it was.
 *
 * A YouTube track in a playlist is stored as `yt:<videoId>`, and a Spotify
 * album or playlist track as `spotify:track:<id>`, until it plays, so the
 * next track, or a first pick, resolves through the same port.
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
import { isSpotifyMetadata, isYouTubeMetadata } from "@/lib/platform-types";
import type { PlatformMetadata, SpotifyMetadata } from "@/lib/platform-types";
import { parseSpotifyTrackPlaceholder } from "@/lib/platform-url-policy";

export type StreamRefreshRequest = {
  /** What the listener reads when that fails. */
  failureMessage: string;
  resolution: PlatformStreamResolutionInput;
};

export type ResolvePlatformStream = (
  input: PlatformStreamResolutionInput
) => Promise<PlatformStreamResolution | null>;

/** Update only the unresolved occurrence being loaded, preserving its position. */
export function withSpotifyTrackStream(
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
          reason: "stream-refresh",
          videoId: track.youtubeVideoId,
        },
      }
    : {
        ...failure,
        resolution: {
          platform: "spotify",
          radio,
          reason: "stream-refresh",
          spotifyId: track.spotifyId,
        },
      };
}

const CANONICAL_PROVIDER_NAMES = {
  bandcamp: "Bandcamp",
  mixcloud: "Mixcloud",
  soundcloud: "SoundCloud",
} as const;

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
        reason: "stream-refresh",
        videoId,
      },
    };
  }
  if (
    metadata?.platform !== "bandcamp" &&
    metadata?.platform !== "mixcloud" &&
    metadata?.platform !== "soundcloud"
  ) {
    return null;
  }
  const canonicalUrl = metadata.url.trim();
  if (!canonicalUrl) {
    return null;
  }
  const providerName = CANONICAL_PROVIDER_NAMES[metadata.platform];
  return {
    failureMessage: `${providerName} doesn't give it out any more. Load it again.`,
    resolution: {
      canonicalUrl,
      platform: metadata.platform,
      radio,
      reason: "stream-refresh",
    },
  };
}

/** What resolves a lazy track, short of the radio and the reason. */
export type LazyTrackRequest =
  | { platform: "spotify"; spotifyId: string }
  | { platform: "youtube"; videoId: string };

/** The request for a lazy `yt:` or `spotify:track:` URL; null for any other. */
export function lazyTrackRequest(streamUrl: string): LazyTrackRequest | null {
  const spotifyId = parseSpotifyTrackPlaceholder(streamUrl);
  if (spotifyId) {
    return { platform: "spotify", spotifyId };
  }
  return streamUrl.startsWith("yt:")
    ? { platform: "youtube", videoId: streamUrl.slice(3) }
    : null;
}

/** Loaded once a stream expires: it brings every platform's client. */
const askPlatform: ResolvePlatformStream = async (input) => {
  const { resolveDjPlatformStreamUrl } =
    await import("@/lib/dj-platform-stream-port");
  return resolveDjPlatformStreamUrl(input);
};

/** No server of the platform could be reached, which may only be the listener's connection. */
export class PlatformUnreachableError extends Schema.TaggedError<PlatformUnreachableError>()(
  "PlatformUnreachableError",
  { cause: Schema.Unknown }
) {}
const isUnreachable = Schema.is(PlatformUnreachableError);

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
 * `radio` with the address of the track that was at `streamUrl` kept on that
 * track, so that it is still known as that one, and the next after it found.
 */
function withTrackStream(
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
    platformMetadata: {
      ...metadata,
      tracks: metadata.tracks.map((track, at) =>
        at === index
          ? {
              ...track,
              format: resolved.streamFormat,
              streamUrl: resolved.streamUrl,
            }
          : track
      ),
    } as PlatformMetadata,
  };
}

/**
 * `radio` set to play `streamUrl`, one of its tracks: a `yt:` or
 * `spotify:track:` track is resolved first and its URL (and a Spotify
 * track's match) kept on the track, so the next track after it is found and
 * an expired stream renews. Null when it can't be resolved or played.
 */
export async function radioOnTrack(
  radio: Radio,
  streamUrl: string,
  resolveStream: ResolvePlatformStream,
  reason: "initial-load" | "playlist-next" = "playlist-next"
): Promise<Radio | null> {
  let resolved: PlatformStreamResolution | null = {
    streamFormat: inferStreamFormat(streamUrl),
    streamUrl,
  };
  const metadata = radio.platformMetadata;
  const spotifyId = parseSpotifyTrackPlaceholder(streamUrl);
  if (spotifyId) {
    const matched = await resolveStream({
      platform: "spotify",
      radio,
      reason,
      spotifyId,
    });
    if (!(matched && isSpotifyMetadata(metadata) && metadata.tracks)) {
      return null;
    }
    return withStream(
      {
        ...radio,
        platformMetadata: withSpotifyTrackStream(metadata, spotifyId, matched),
      },
      matched
    );
  }
  if (streamUrl.startsWith("yt:")) {
    const videoId = streamUrl.slice(3);
    resolved = await resolveStream({
      platform: "youtube",
      radio,
      reason,
      videoId,
    });
    if (!resolved) {
      return null;
    }
    if (isYouTubeMetadata(metadata) && metadata.tracks) {
      const played = resolved.streamUrl;
      return withStream(
        {
          ...radio,
          platformMetadata: {
            ...metadata,
            tracks: metadata.tracks.map((track) =>
              track.videoId === videoId
                ? { ...track, streamUrl: played }
                : track
            ),
          },
        },
        resolved
      );
    }
  } else if (metadata && "tracks" in metadata && metadata.tracks) {
    const track = metadata.tracks.find((item) => item.streamUrl === streamUrl);
    if (track && "format" in track && track.format) {
      resolved = { streamFormat: track.format, streamUrl };
    }
  }
  return withStream(radio, resolved);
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
