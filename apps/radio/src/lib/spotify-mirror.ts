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
    return [];
  }
}

async function resolveFirstPlayableMatch(
  ranked: ReturnType<typeof rankMirrorCandidates>,
  youtube: SpotifyTrackStreamOptions["youtube"],
  signal?: AbortSignal
): Promise<SpotifyTrackStreamResponse> {
  for (const scored of ranked) {
    signal?.throwIfAborted();
    const videoId = extractVideoId(scored.candidate);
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
    } catch (error) {
      if (signal?.aborted) {
        throw error;
      }
    }
  }
  return { error: SPOTIFY_NO_MATCH_ERROR, success: false };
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

  const candidateList: SpotifyYouTubeCandidate[] = [];
  const seen = new Set<string>();
  const addCandidates = (items: readonly SpotifyYouTubeCandidate[]) => {
    for (const item of items) {
      if (!seen.has(item.videoId)) {
        seen.add(item.videoId);
        candidateList.push(item);
      }
    }
  };

  addCandidates(await searchYouTubeCandidates(youtube, query, "songs", signal));
  signal?.throwIfAborted();

  let ranked = rankMirrorCandidates(
    trackMedia,
    candidateList.map(candidateToMedia),
    minScore
  );

  if (ranked.length === 0) {
    addCandidates(
      await searchYouTubeCandidates(youtube, query, "videos", signal)
    );
    signal?.throwIfAborted();
    ranked = rankMirrorCandidates(
      trackMedia,
      candidateList.map(candidateToMedia),
      minScore
    );
  }

  return resolveFirstPlayableMatch(ranked, youtube, signal);
}

export async function resolveSpotifyItemStream(
  metadata: SpotifyMetadata,
  options: SpotifyTrackStreamOptions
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

  for (const [index, track] of tracks.entries()) {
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
  }

  return {
    error: `No playable track found in this Spotify ${metadata.itemType}`,
    success: false,
  };
}
