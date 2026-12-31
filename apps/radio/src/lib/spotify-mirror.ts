import { openSong, Upstream } from "@avoid.quest/sources";
import type { SongSource } from "@avoid.quest/sources";
import { Effect } from "effect";

import type {
  SpotifyMetadata,
  SpotifyTrackInfo,
  SpotifyYouTubeSource,
} from "@/lib/platform-types";
import { getSpotifyTrackPlaceholder } from "@/lib/platform-url-policy";
import { runtime } from "@/lib/runtime";

const FIRST_TRACK_ATTEMPTS = 3;

type SpotifyStreamOptions = {
  signal?: AbortSignal;
  youtube: SpotifyYouTubeSource;
};

type SpotifyStream = { streamUrl: string; youtubeVideoId: string };

const ask = <A>(work: (signal: AbortSignal) => Promise<A>) =>
  Effect.tryPromise({
    catch: (cause) =>
      new Upstream({
        message: cause instanceof Error ? cause.message : String(cause),
      }),
    try: work,
  });

/**
 * YouTube's songs first, which few servers know, and any video beside them. As two sources, or songs
 * that don't play would use up the tries of the videos, too.
 */
const youtubeSources = (youtube: SpotifyYouTubeSource) =>
  (["songs", "videos"] as const).map(
    (filter): SongSource<{ item?: undefined; streamUrl: string }> => ({
      getMedia: (videoId) =>
        ask(async (signal) => {
          const streamUrl = await youtube.resolveStream(videoId, signal);
          if (!streamUrl) {
            throw new Error("Empty YouTube stream URL");
          }
          return { streamUrl };
        }),
      id: `youtube-${filter}`,
      search: (query) =>
        ask(async (signal) => {
          const videos = await youtube.search(query, filter, signal);
          return {
            items: videos.map(({ author, duration, title, videoId }) => ({
              creator: { name: author },
              durationSec: duration,
              id: videoId,
              kind: "video" as const,
              source: `youtube-${filter}`,
              title,
              type: "media" as const,
              url: videoId,
            })),
          };
        }),
    })
  );

/** The YouTube upload a Spotify track plays from. Rejects when none is it, or none plays. */
export const resolveSpotifyTrackStream = (
  {
    artist,
    artists,
    duration,
    name,
  }: Pick<SpotifyTrackInfo, "artist" | "duration" | "name"> & {
    artists?: readonly string[];
  },
  { signal, youtube }: SpotifyStreamOptions
): Promise<SpotifyStream> =>
  runtime.runPromise(
    openSong(
      { artist, artists, durationSec: duration, title: name },
      youtubeSources(youtube)
    ).pipe(
      Effect.map(({ media, version }) => ({
        streamUrl: media.streamUrl,
        youtubeVideoId: version.id,
      }))
    ),
    { signal }
  );

/** A Spotify link's stream: a track's own, or that of the first track that plays. */
export async function resolveSpotifyItemStream(
  metadata: SpotifyMetadata,
  options: SpotifyStreamOptions
): Promise<{ metadata: SpotifyMetadata; streamUrl: string }> {
  if (metadata.itemType === "track") {
    const { artist = "", name = "" } = metadata;
    const stream = await resolveSpotifyTrackStream(
      { ...metadata, artist, name },
      options
    );
    return {
      metadata: { ...metadata, ...stream },
      streamUrl: stream.streamUrl,
    };
  }

  const tracks = metadata.tracks ?? [];
  let failure: unknown;
  for (const [index, track] of tracks
    .slice(0, FIRST_TRACK_ATTEMPTS)
    .entries()) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- The first track in order that plays is taken.
      const stream = await resolveSpotifyTrackStream(track, options);
      return {
        metadata: {
          ...metadata,
          currentTrackIndex: index,
          streamUrl: stream.streamUrl,
          tracks: tracks.map((entry, entryIndex) => ({
            ...entry,
            ...(entryIndex === index
              ? stream
              : {
                  streamUrl:
                    entry.streamUrl ||
                    getSpotifyTrackPlaceholder(entry.spotifyId),
                }),
          })),
        },
        streamUrl: stream.streamUrl,
      };
    } catch (error) {
      options.signal?.throwIfAborted();
      failure ??= error;
    }
  }
  throw new Error(
    `No playable track found in this Spotify ${metadata.itemType}`,
    {
      cause: failure,
    }
  );
}
