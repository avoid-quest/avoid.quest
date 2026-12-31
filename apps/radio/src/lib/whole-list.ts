/**
 * What is in a list, read by the page a step at a time: one request to Radio's
 * server may ask other sites for no more than 50 things.
 */

import { AppError } from "@avoid.quest/error";
import { parseYouTubeUrl } from "@avoid.quest/sources/youtube";

import {
  openSourceList,
  readSourceList,
  readSourceLists,
} from "@/lib/platform-client";
import type { PlatformItem } from "@/lib/platform-client";
import { LISTS_AT_ONCE, MAX_LIST_TRACKS } from "@/lib/platform-types";
import type {
  OpenedList,
  PageTrackInfo,
  PlatformMetadata,
  SourceListPage,
  UnifiedSearchResult,
  YouTubeTrackInfo,
} from "@/lib/platform-types";
import {
  detectPlayablePlatformFromUrl,
  getPageTrackPlaceholder,
} from "@/lib/platform-url-policy";
import { getYouTubeClient } from "@/lib/youtube";

const isYouTube = (url: string) =>
  detectPlayablePlatformFromUrl(url) === "youtube";

/** A list by its name, with the first page of what is in it. */
export async function openList(
  url: string,
  signal?: AbortSignal
): Promise<OpenedList> {
  if (!isYouTube(url)) {
    return await openSourceList(url, signal);
  }
  // YouTube is asked from here, as for all of its links.
  const {
    artist,
    artwork,
    thumbnail,
    title = "",
    ...page
  } = await getYouTubeClient().readPlaylist(url, undefined, signal);
  return {
    ...(artist ? { artist } : {}),
    ...(artwork ? { artwork } : {}),
    ...(thumbnail ? { thumbnail } : {}),
    page,
    title,
    type: "playlist",
    url,
  };
}

/** The page of a list after the one that gave `cursor`. */
export const readListPage = (
  url: string,
  cursor: string,
  signal?: AbortSignal
): Promise<SourceListPage> =>
  isYouTube(url)
    ? getYouTubeClient().readPlaylist(url, cursor, signal)
    : readSourceList(url, cursor, signal);

const toPageTrack = ({
  artist,
  duration,
  thumbnail,
  title,
  url,
}: UnifiedSearchResult): PageTrackInfo => ({
  ...(artist ? { artist } : {}),
  ...(duration === undefined ? {} : { duration }),
  name: title,
  streamUrl: getPageTrackPlaceholder(url),
  ...(thumbnail ? { thumbnail } : {}),
  url,
});

const toYouTubeTrack = ({
  duration,
  thumbnail,
  title,
  url,
}: UnifiedSearchResult): YouTubeTrackInfo[] => {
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
};

/** The list as a deck names it. Each track is asked for its address once it plays. */
function toMetadata(
  { artist, artwork, thumbnail, title, type, url }: Omit<OpenedList, "page">,
  found: readonly UnifiedSearchResult[]
): PlatformMetadata {
  const about = <T extends PageTrackInfo | YouTubeTrackInfo>(tracks: T[]) => {
    const cover = artwork ?? tracks[0]?.thumbnail;
    return {
      ...(artist ? { artist } : {}),
      ...(cover ? { artwork: cover } : {}),
      ...(thumbnail ? { thumbnail } : {}),
      duration: tracks.reduce((sum, track) => sum + (track.duration ?? 0), 0),
      name: title,
      streamUrl: tracks[0]?.streamUrl ?? "",
      trackCount: tracks.length,
      tracks,
      url,
    };
  };
  const platform = detectPlayablePlatformFromUrl(url);
  switch (platform) {
    case "bandcamp": {
      return {
        ...about(found.map(toPageTrack)),
        itemType: type === "album" || type === "artist" ? type : "collection",
        platform,
      };
    }
    case "mixcloud":
    case "soundcloud": {
      return {
        ...about(found.map(toPageTrack)),
        itemType: type === "playlist" ? type : "user",
        platform,
      };
    }
    case "youtube": {
      const list = parseYouTubeUrl(url);
      return {
        ...about(found.flatMap(toYouTubeTrack)),
        itemType: "playlist",
        platform,
        ...(list?.kind === "playlist" ? { playlistId: list.playlistId } : {}),
      };
    }
    default: {
      return {
        ...about(found.map(toPageTrack)),
        itemType: "show",
        platform: "radio-shows",
      };
    }
  }
}

const PAGES = {
  open: openList,
  readLists: readSourceLists,
  readPage: readListPage,
};

export type WholeList = PlatformItem & {
  /** Something in it couldn't be read, so it is shorter than it should be. */
  isPartial: boolean;
};

/**
 * All of a list up to `MAX_LIST_TRACKS`, in its order, with the tracks of the
 * lists in it, such as a label's albums, in their places.
 */
export async function readWholeList(
  url: string,
  signal?: AbortSignal,
  { open, readLists, readPage }: typeof PAGES = PAGES
): Promise<WholeList> {
  const { page: firstPage, ...list } = await open(url, signal);
  const found: UnifiedSearchResult[] = [];
  let isPartial = false;
  const lose = (): undefined => {
    signal?.throwIfAborted();
    isPartial = true;
  };
  const isFull = () => found.length >= MAX_LIST_TRACKS;

  /** Takes a list's pages from `first` on. */
  const take = async (
    listUrl: string,
    first: SourceListPage,
    isInner = false
  ) => {
    const cursors = new Set<string>();
    let page: SourceListPage | undefined = first;
    while (page) {
      for (
        let at = 0;
        at < page.items.length && !isFull();
        at += LISTS_AT_ONCE
      ) {
        const part = page.items.slice(at, at + LISTS_AT_ONCE);
        const lists = isInner ? [] : part.filter(({ isList }) => isList);
        const opened =
          lists.length > 0
            ? // oxlint-disable-next-line no-await-in-loop -- No more than are needed, and few at a time.
              await readLists(
                lists.map((inner) => inner.url),
                signal
              ).catch(lose)
            : undefined;
        for (const item of part) {
          const inner = opened?.[lists.indexOf(item)];
          if (inner) {
            // oxlint-disable-next-line no-await-in-loop -- Its songs come before those after it.
            await take(item.url, inner, true);
          } else if (item.isList) {
            lose();
          } else if (item.streamable !== false) {
            found.push(item);
          }
        }
      }
      const { nextCursor }: SourceListPage = page;
      if (!nextCursor || cursors.has(nextCursor) || isFull()) {
        return;
      }
      cursors.add(nextCursor);
      // oxlint-disable-next-line no-await-in-loop -- Each page says where the next one is.
      page = await readPage(listUrl, nextCursor, signal).catch(lose);
    }
  };
  await take(list.url, firstPage);

  const metadata = toMetadata(list, found.slice(0, MAX_LIST_TRACKS));
  const streamUrl = ("streamUrl" in metadata && metadata.streamUrl) || "";
  if (!streamUrl) {
    throw new AppError({
      category: isPartial ? "dependency" : "validation",
      code: "SOURCE_LIST_EMPTY",
      expected: true,
      safeMessage: isPartial
        ? "Couldn't open it. Try again in a bit."
        : "There's nothing to play in it.",
    });
  }
  return { isPartial, metadata, streamUrl };
}
