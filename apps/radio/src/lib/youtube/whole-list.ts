import { parseYouTubeUrl } from "@avoid.quest/sources/youtube";

import { MAX_LIST_TRACKS } from "@/lib/platform-types";
import type { YouTubeMetadata, YouTubeTrackInfo } from "@/lib/platform-types";

import type { YouTubeClient, YouTubeListPage } from "./client";

const tracksOf = ({ items }: YouTubeListPage): YouTubeTrackInfo[] =>
  items.flatMap(({ duration, thumbnail, title, url }) => {
    const video = parseYouTubeUrl(url);
    return video?.kind === "video"
      ? [
          {
            ...(duration === undefined ? {} : { duration }),
            name: title,
            streamUrl: `yt:${video.videoId}`,
            ...(thumbnail ? { thumbnail } : {}),
            videoId: video.videoId,
          },
        ]
      : [];
  });

/** All of a playlist, or of a channel's videos, each asked for once it plays. */
export async function readWholeYouTubeList(
  client: Pick<YouTubeClient, "readPlaylist">,
  url: string,
  signal?: AbortSignal
): Promise<{ metadata: YouTubeMetadata; streamUrl: string }> {
  const about = await client.readPlaylist(url, undefined, signal);
  const tracks = tracksOf(about);
  let cursor = about.nextCursor;
  while (cursor && tracks.length < MAX_LIST_TRACKS) {
    // A later page that fails ends the list where it is.
    // biome-ignore lint/performance/noAwaitInLoops: each page names the next
    const page = await client
      .readPlaylist(url, cursor, signal)
      .catch(() => null);
    signal?.throwIfAborted();
    tracks.push(...(page ? tracksOf(page) : []));
    cursor = page?.nextCursor;
  }
  const [first] = tracks;
  if (!first) {
    throw new Error("The YouTube list has no videos");
  }
  const list = parseYouTubeUrl(url);
  return {
    metadata: {
      ...(about.artist ? { artist: about.artist } : {}),
      ...(about.artwork ? { artwork: about.artwork } : {}),
      itemType: "playlist",
      name: about.title,
      platform: "youtube",
      ...(list?.kind === "playlist" ? { playlistId: list.playlistId } : {}),
      streamUrl: first.streamUrl,
      trackCount: Math.min(tracks.length, MAX_LIST_TRACKS),
      tracks: tracks.slice(0, MAX_LIST_TRACKS),
      url,
    },
    streamUrl: first.streamUrl,
  };
}
