import { AppError } from "@avoid.quest/error";

import type { Radio } from "@/lib/audio";
import { inferStreamFormat } from "@/lib/audio/playback/stream-format";
import type { StreamFormat } from "@/lib/audio/playback/stream-format";
import { resolvePlatformItem } from "@/lib/platform-client";
import { PlatformUnreachableError } from "@/lib/platform-stream-refresh";
import { isSpotifyMetadata } from "@/lib/platform-types";
import {
  resolveSpotifyTrackStream,
  toSpotifyMatchTrack,
} from "@/lib/spotify-mirror";
import { getYouTubeClient, YouTubeProviderAggregateError } from "@/lib/youtube";

type StreamResolutionReason =
  | "initial-load"
  | "playlist-next"
  | "stream-refresh";

type YouTubeStreamResolutionInput = {
  platform: "youtube";
  reason: StreamResolutionReason;
  signal?: AbortSignal;
  videoId: string;
  radio: Radio;
};

/** A Spotify track of `radio`, matched to a YouTube upload. */
type SpotifyStreamResolutionInput = {
  platform: "spotify";
  reason: StreamResolutionReason;
  signal?: AbortSignal;
  spotifyId: string;
  radio: Radio;
};

type CanonicalPlatformStreamResolutionInput = {
  canonicalUrl: string;
  platform: "bandcamp" | "mixcloud" | "soundcloud";
  reason: "stream-refresh";
  signal?: AbortSignal;
  radio: Radio;
};

type PlatformStreamResolutionInput =
  | CanonicalPlatformStreamResolutionInput
  | SpotifyStreamResolutionInput
  | YouTubeStreamResolutionInput;

type PlatformStreamResolution = {
  streamFormat: StreamFormat;
  streamUrl: string;
  /** The upload a Spotify track was matched to, to renew it by. */
  youtubeVideoId?: string;
};

type SelectedCollectionStream = {
  format?: StreamFormat;
  streamUrl: string;
};

function selectRefreshedCollectionStream(
  radio: Radio,
  resolvedStreamUrl: string,
  resolvedMetadata: NonNullable<Radio["platformMetadata"]>
): SelectedCollectionStream {
  const currentMetadata = radio.platformMetadata;
  if (!(currentMetadata && "tracks" in currentMetadata)) {
    return { streamUrl: resolvedStreamUrl };
  }
  if (!(
    currentMetadata.tracks &&
    "tracks" in resolvedMetadata &&
    resolvedMetadata.tracks
  )) {
    return { streamUrl: resolvedStreamUrl };
  }
  const currentIndex = currentMetadata.tracks.findIndex(
    (track) => track.streamUrl === radio.streamUrl
  );
  return (
    resolvedMetadata.tracks[currentIndex] ?? { streamUrl: resolvedStreamUrl }
  );
}

function resolvedStream(
  streamUrl: string,
  streamFormat = inferStreamFormat(streamUrl)
): PlatformStreamResolution {
  return { streamFormat, streamUrl };
}

async function resolveSpotifyStream(
  input: SpotifyStreamResolutionInput,
  getClient: typeof getYouTubeClient
): Promise<PlatformStreamResolution | null> {
  const metadata = input.radio.platformMetadata;
  if (!isSpotifyMetadata(metadata)) {
    return null;
  }
  const track =
    metadata.itemType === "track" && metadata.spotifyId === input.spotifyId
      ? metadata
      : metadata.tracks?.find((item) => item.spotifyId === input.spotifyId);
  if (!track?.name) {
    return null;
  }
  try {
    const stream = await resolveSpotifyTrackStream(
      toSpotifyMatchTrack({
        artist: track.artist ?? "",
        duration: track.duration,
        name: track.name,
      }),
      {
        signal: input.signal,
        youtube: getClient(),
      }
    );
    return stream.success
      ? {
          ...resolvedStream(stream.streamUrl),
          youtubeVideoId: stream.match.videoId,
        }
      : null;
  } catch {
    return null;
  }
}

/**
 * Whether no server answered `error`'s request. A failed `fetch` is a `TypeError`, and Radio's
 * server says "network" when it couldn't reach the platform itself.
 */
const isUnreachable = (error: unknown): boolean => {
  if (error instanceof YouTubeProviderAggregateError) {
    return error.isUnreachable;
  }
  return error instanceof AppError
    ? error.category === "network"
    : error instanceof TypeError;
};

export async function resolveDjPlatformStreamUrl(
  input: PlatformStreamResolutionInput,
  dependencies: {
    getYouTubeClient?: typeof getYouTubeClient;
    resolvePlatformItem?: typeof resolvePlatformItem;
  } = {}
): Promise<PlatformStreamResolution | null> {
  switch (input.platform) {
    case "youtube": {
      try {
        const streamUrl = await (
          dependencies.getYouTubeClient ?? getYouTubeClient
        )().resolveStream(input.videoId, input.signal);
        return resolvedStream(streamUrl);
      } catch (error) {
        throw input.reason === "stream-refresh" && isUnreachable(error)
          ? new PlatformUnreachableError({ cause: error })
          : error;
      }
    }
    case "spotify": {
      return await resolveSpotifyStream(
        input,
        dependencies.getYouTubeClient ?? getYouTubeClient
      );
    }
    case "bandcamp":
    case "mixcloud":
    case "soundcloud": {
      try {
        const resolved = await (
          dependencies.resolvePlatformItem ?? resolvePlatformItem
        )(input.canonicalUrl, input.signal);
        const selected = selectRefreshedCollectionStream(
          input.radio,
          resolved.streamUrl,
          resolved.metadata
        );
        return resolvedStream(
          selected.streamUrl,
          selected.format ??
            (selected.streamUrl === resolved.streamUrl
              ? (resolved.format ?? inferStreamFormat(selected.streamUrl))
              : inferStreamFormat(selected.streamUrl))
        );
      } catch (error) {
        if (isUnreachable(error)) {
          throw new PlatformUnreachableError({ cause: error });
        }
        return null;
      }
    }
    default: {
      return null;
    }
  }
}

export type { PlatformStreamResolution, PlatformStreamResolutionInput };
