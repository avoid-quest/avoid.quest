import type { Media } from "@avoid.quest/sources";
import {
  buildSpotifyMirrorQuery,
  rankMirrorCandidates,
  SPOTIFY_MATCH_MIN_SCORE,
} from "@avoid.quest/sources/spotify";

import type {
  SpotifyMetadata,
  SpotifyTrackInfo,
  SpotifyYouTubeCandidate,
  SpotifyYouTubeMatch,
  SpotifyYouTubeSource,
} from "@/lib/platform-types";
import { getSpotifyTrackPlaceholder } from "@/lib/platform-url-policy";

const MAX_STREAM_ATTEMPTS = 2;
const DEFAULT_FIRST_TRACK_ATTEMPTS = 3;

export const SPOTIFY_NO_MATCH_ERROR =
  "Could not find a matching YouTube upload for this Spotify track.";

export type SpotifyMatchTrack = {
  name: string;
  artists: readonly string[];
  artistCredit?: string;
  duration?: number;
};

type SpotifyTrackStreamOptions = {
  minScore?: number;
  signal?: AbortSignal;
  youtube: SpotifyYouTubeSource;
};

type SpotifyItemStreamOptions = SpotifyTrackStreamOptions & {
  firstTrackAttempts?: number;
};

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message
    ? error.message
    : "Unknown error occurred";
}

type SpotifyTrackStreamResponse =
  | { success: true; streamUrl: string; match: SpotifyYouTubeMatch }
  | { success: false; error: string };

type SpotifyItemStreamResponse =
  | { success: true; metadata: SpotifyMetadata; streamUrl: string }
  | { success: false; error: string };

function splitArtistCredit(credit: string | undefined): string[] {
  if (!credit) {
    return [];
  }
  return credit
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

export function toSpotifyMatchTrack(
  source: Pick<SpotifyTrackInfo, "artist" | "duration" | "name"> & {
    artists?: readonly string[];
  }
): SpotifyMatchTrack {
  const artists =
    source.artists && source.artists.length > 0
      ? source.artists
      : splitArtistCredit(source.artist);
  return {
    ...(source.artist ? { artistCredit: source.artist } : {}),
    artists,
    ...(source.duration === undefined ? {} : { duration: source.duration }),
    name: source.name,
  };
}

function toSpotifyMedia(track: SpotifyMatchTrack, id = "spotify-track"): Media {
  const creatorName =
    track.artistCredit?.trim() || track.artists.join(", ").trim();
  return {
    ...(creatorName ? { creator: { name: creatorName } } : {}),
    ...(track.duration === undefined ? {} : { durationSec: track.duration }),
    id,
    kind: "track",
    source: "spotify",
    title: track.name,
    type: "media",
    url: `https://open.spotify.com/track/${id}`,
  };
}

function candidateToMedia(candidate: SpotifyYouTubeCandidate): Media {
  return {
    creator: { name: candidate.author },
    ...(candidate.duration === undefined
      ? {}
      : { durationSec: candidate.duration }),
    id: `youtube:${candidate.videoId}`,
    kind: "video",
    source: "youtube",
    title: candidate.title,
    type: "media",
    url: `https://www.youtube.com/watch?v=${candidate.videoId}`,
  };
}

function extractVideoId(media: Media): string {
  return media.id.startsWith("youtube:")
    ? media.id.slice("youtube:".length)
    : media.id;
}

async function searchYouTubeCandidates(
  youtube: SpotifyTrackStreamOptions["youtube"],
  query: string,
  filter: "songs" | "videos",
  signal?: AbortSignal
): Promise<readonly SpotifyYouTubeCandidate[]> {
  try {
    return await youtube.search(query, filter, signal);
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }
    throw new Error(`YouTube search failed: ${errorMessage(error)}`, {
      cause: error,
    });
  }
}

type StreamAttemptResult =
  | { success: true; streamUrl: string; match: SpotifyYouTubeMatch }
  | { success: false; error?: unknown };

async function resolveFirstPlayableMatch(
  ranked: ReturnType<typeof rankMirrorCandidates>,
  tried: Set<string>,
  youtube: SpotifyTrackStreamOptions["youtube"],
  signal?: AbortSignal
): Promise<StreamAttemptResult> {
  let lastError: unknown;
  const seen = new Set(tried);
  const untried = ranked.filter((scored) => {
    const videoId = extractVideoId(scored.candidate);
    if (seen.has(videoId)) {
      return false;
    }
    seen.add(videoId);
    return true;
  });
  for (const scored of untried.slice(0, MAX_STREAM_ATTEMPTS)) {
    signal?.throwIfAborted();
    const videoId = extractVideoId(scored.candidate);
    tried.add(videoId);
    try {
      // biome-ignore lint/performance/noAwaitInLoops: try highest-ranked mirror candidates in priority order
      const streamUrl = await youtube.resolveStream(videoId, signal);
      if (streamUrl) {
        return {
          match: {
            author: scored.candidate.creator?.name ?? "",
            ...(scored.candidate.durationSec === undefined
              ? {}
              : { duration: scored.candidate.durationSec }),
            ...(scored.durationDelta === undefined
              ? {}
              : { durationDelta: scored.durationDelta }),
            score: scored.score,
            title: scored.candidate.title,
            videoId,
          },
          streamUrl,
          success: true,
        };
      }
      lastError = new Error("Empty YouTube stream URL");
    } catch (error) {
      if (signal?.aborted) {
        throw error;
      }
      lastError = error;
    }
  }
  return { error: lastError, success: false };
}

export async function resolveSpotifyTrackStream(
  track: SpotifyMatchTrack,
  {
    minScore = SPOTIFY_MATCH_MIN_SCORE,
    signal,
    youtube,
  }: SpotifyTrackStreamOptions
): Promise<SpotifyTrackStreamResponse> {
  signal?.throwIfAborted();
  const trackMedia = toSpotifyMedia(track);
  const query = buildSpotifyMirrorQuery(trackMedia);
  if (!query) {
    return { error: SPOTIFY_NO_MATCH_ERROR, success: false };
  }

  const tried = new Set<string>();
  let matched = false;
  let streamError: unknown;

  try {
    const songs = await searchYouTubeCandidates(
      youtube,
      query,
      "songs",
      signal
    );
    signal?.throwIfAborted();
    const songMatches = rankMirrorCandidates(
      trackMedia,
      songs.map(candidateToMedia),
      minScore
    );
    matched = songMatches.length > 0;
    const fromSongs = await resolveFirstPlayableMatch(
      songMatches,
      tried,
      youtube,
      signal
    );
    if (fromSongs.success) {
      return fromSongs;
    }
    streamError = fromSongs.error;
    signal?.throwIfAborted();

    const videos = await searchYouTubeCandidates(
      youtube,
      query,
      "videos",
      signal
    );
    signal?.throwIfAborted();
    const videoMatches = rankMirrorCandidates(
      trackMedia,
      videos.map(candidateToMedia),
      minScore
    );
    matched ||= videoMatches.length > 0;
    const fromVideos = await resolveFirstPlayableMatch(
      videoMatches,
      tried,
      youtube,
      signal
    );
    if (fromVideos.success) {
      return fromVideos;
    }
    streamError = fromVideos.error ?? streamError;
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }
    return { error: errorMessage(error), success: false };
  }

  return {
    error: matched
      ? `Matched YouTube video could not be streamed: ${errorMessage(streamError)}`
      : SPOTIFY_NO_MATCH_ERROR,
    success: false,
  };
}

export async function resolveSpotifyItemStream(
  metadata: SpotifyMetadata,
  options: SpotifyItemStreamOptions
): Promise<SpotifyItemStreamResponse> {
  if (metadata.itemType === "track") {
    const matchTrack = toSpotifyMatchTrack({
      artist: metadata.artist ?? "",
      artists: metadata.artists,
      duration: metadata.duration,
      name: metadata.name ?? "",
    });
    const matched = await resolveSpotifyTrackStream(matchTrack, options);
    if (!matched.success) {
      return matched;
    }
    return {
      metadata: {
        ...metadata,
        streamUrl: matched.streamUrl,
        youtubeMatch: matched.match,
        youtubeVideoId: matched.match.videoId,
      },
      streamUrl: matched.streamUrl,
      success: true,
    };
  }

  const tracks = metadata.tracks ?? [];
  if (tracks.length === 0) {
    return {
      error: "This Spotify collection has no playable tracks.",
      success: false,
    };
  }

  const attempts = Math.max(
    1,
    options.firstTrackAttempts ?? DEFAULT_FIRST_TRACK_ATTEMPTS
  );
  let firstError: string | undefined;
  for (const [index, track] of tracks.slice(0, attempts).entries()) {
    options.signal?.throwIfAborted();
    // biome-ignore lint/performance/noAwaitInLoops: match the first playable track in order
    const matched = await resolveSpotifyTrackStream(
      toSpotifyMatchTrack(track),
      options
    );
    if (matched.success) {
      const updatedTracks = tracks.map((entry, entryIndex) =>
        entryIndex === index
          ? {
              ...entry,
              streamUrl: matched.streamUrl,
              youtubeMatch: matched.match,
              youtubeVideoId: matched.match.videoId,
            }
          : {
              ...entry,
              streamUrl:
                entry.streamUrl || getSpotifyTrackPlaceholder(entry.spotifyId),
            }
      );
      return {
        metadata: {
          ...metadata,
          currentTrackIndex: index,
          streamUrl: matched.streamUrl,
          tracks: updatedTracks,
        },
        streamUrl: matched.streamUrl,
        success: true,
      };
    }
    firstError ??= matched.error;
  }

  return {
    error: `No playable track found in this Spotify ${metadata.itemType}: ${firstError ?? SPOTIFY_NO_MATCH_ERROR}`,
    success: false,
  };
}
