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
  failureMessage: string;
  resolution: PlatformStreamResolutionInput;
};

export type ResolvePlatformStream = (
  input: PlatformStreamResolutionInput
) => Promise<PlatformStreamResolution | null>;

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

export type LazyTrackRequest =
  | { canonicalUrl: string; platform: PagePlatform }
  | { platform: "spotify"; spotifyId: string }
  | { platform: "youtube"; videoId: string };

export function lazyTrackFailure({ platform }: LazyTrackRequest): string {
  if (platform === "spotify") {
    return "Couldn't get it from YouTube.";
  }
  const name =
    platform === "youtube" ? "YouTube" : PAGE_PLATFORM_NAMES[platform];
  return `${name} doesn't give it out right now.`;
}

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

export class PlatformUnreachableError extends Schema.TaggedError<PlatformUnreachableError>()(
  "PlatformUnreachableError",
  { cause: Schema.Unknown }
) {}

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

export class StreamRefreshError extends Schema.TaggedError<StreamRefreshError>()(
  "StreamRefreshError",
  {
    cause: Schema.optional(Schema.Unknown),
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
