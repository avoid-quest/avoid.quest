import { AppError } from "@avoid.quest/error";

import type { Radio } from "@/lib/audio";
import { inferStreamFormat } from "@/lib/audio/playback/stream-format";
import type { StreamFormat } from "@/lib/audio/playback/stream-format";
import {
  findTrackIndex,
  playingName,
} from "@/lib/external-url/metadata-helpers";
import { resolvePlatformItem } from "@/lib/platform-client";
import { PlatformUnreachableError } from "@/lib/platform-stream-refresh";
import { isSpotifyMetadata } from "@/lib/platform-types";
import type { PlatformTrack } from "@/lib/platform-types";
import { isListLink, parsePageTrack } from "@/lib/platform-url-policy";
import type { PagePlatform } from "@/lib/platform-url-policy";
import { resolveSpotifyTrackStream } from "@/lib/spotify-mirror";
import { readWholeList } from "@/lib/whole-list";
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
  platform: PagePlatform;
  reason: StreamResolutionReason;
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

/**
 * The page that gives `radio`'s track an address. An album or a set saved
 * before December 2026 knows none of its songs' pages, only their addresses,
 * which expire: there it is the page of the song by that name or place.
 */
async function trackPage(
  { canonicalUrl, radio, signal }: CanonicalPlatformStreamResolutionInput,
  readList: typeof readWholeList
): Promise<string | null> {
  if (!isListLink(canonicalUrl)) {
    return canonicalUrl;
  }
  const saved = radio.platformMetadata;
  const index = findTrackIndex(saved, radio.streamUrl);
  const { metadata } = await readList(canonicalUrl, signal);
  const tracks = "tracks" in metadata ? (metadata.tracks ?? []) : [];
  const name = playingName(radio);
  const isNamed = (other?: PlatformTrack) =>
    other !== undefined && "name" in other && other.name === name;
  const there = tracks[index];
  // Two songs may have one name, so the place counts first.
  const track = isNamed(there) ? there : (tracks.find(isNamed) ?? there);
  return track ? parsePageTrack(track.streamUrl) : null;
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
    const { streamUrl, youtubeVideoId } = await resolveSpotifyTrackStream(
      { ...track, artist: track.artist ?? "", name: track.name },
      { signal: input.signal, youtube: getClient() }
    );
    return { ...resolvedStream(streamUrl), youtubeVideoId };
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
    readWholeList?: typeof readWholeList;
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
    case "radio-shows":
    case "soundcloud": {
      try {
        const page = await trackPage(
          input,
          dependencies.readWholeList ?? readWholeList
        );
        if (!page) {
          return null;
        }
        const { format, streamUrl } = await (
          dependencies.resolvePlatformItem ?? resolvePlatformItem
        )(page, input.signal);
        return resolvedStream(streamUrl, format);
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
