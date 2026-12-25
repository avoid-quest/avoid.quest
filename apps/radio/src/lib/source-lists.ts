/**
 * What Radio's server reads of lists: a show of a station, an album, a user,
 * a fan's collection. kit knows the sites; this says it in Radio's words.
 */

import { listAny, mediaIn, resolveAny } from "@avoid.quest/sources";
import type { Media, MediaDelivery, StreamFormat } from "@avoid.quest/sources";
import { Bandcamp } from "@avoid.quest/sources/bandcamp";
import { Mixcloud } from "@avoid.quest/sources/mixcloud";
import { Radio } from "@avoid.quest/sources/radio";
import { SoundCloud } from "@avoid.quest/sources/soundcloud";
import { Spotify } from "@avoid.quest/sources/spotify";
import { Effect, Stream } from "effect";

import { EPISODE_RELAY_PATH } from "@/lib/episode-relay-path";
import { MAX_LIST_TRACKS } from "@/lib/platform-types";
import type {
  OpenedList,
  PageTrackInfo,
  PlatformStreamFormat,
  SourceListPage,
} from "@/lib/platform-types";
import {
  getPageTrackPlaceholder,
  isWebAudioCapableFormat,
} from "@/lib/platform-url-policy";
import { toListEntry, toSearchResult } from "@/lib/source-result";

/** Every source whose lists the server reads. YouTube's are read in the browser. */
const LISTS = [Radio, Bandcamp, SoundCloud, Mixcloud, Spotify];

/** What is read by then plays: a long collection is one request per album. */
const READING_TIME = "20 seconds";

/** Past episodes and shows of kit's stations, in kit's order. */
export const searchShows = Effect.fn("radio.searchShows")(function* (
  query: string
) {
  const page = yield* Radio.search(query, { limit: 20 });
  return page.items.flatMap(toSearchResult);
});

/** A page of a list, for people to choose from. */
export const readList = Effect.fn("radio.readList")(function* (
  url: string,
  cursor?: string
) {
  const page = yield* listAny(url, LISTS, cursor ? { cursor } : {});
  return {
    items: page.items.flatMap(toListEntry),
    ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
    ...(page.total === undefined ? {} : { total: page.total }),
  } satisfies SourceListPage;
});

/** A list that somebody opens. */
export const openList = Effect.fn("radio.openList")(function* (url: string) {
  // One after the other: what the first one reads answers most of the second.
  const about = yield* resolveAny(url, LISTS);
  const page = yield* readList(url);
  return { page, title: about.title, url: about.url } satisfies OpenedList;
});

const toPageTrack = (item: Media): PageTrackInfo => ({
  ...(item.creator?.name ? { artist: item.creator.name } : {}),
  ...(item.durationSec === undefined ? {} : { duration: item.durationSec }),
  name: item.title,
  streamUrl: getPageTrackPlaceholder(item.url),
  ...(item.images?.[0]?.url ? { thumbnail: item.images[0].url } : {}),
  url: item.url,
});

/**
 * All of a list, for a deck to play through. Each track is known by its page,
 * so nothing in it expires, and none is asked for before it plays.
 */
export const readWholeList = Effect.fn("radio.readWholeList")(function* (
  url: string
) {
  const list = yield* resolveAny(url, LISTS);
  const tracks: PageTrackInfo[] = [];
  yield* mediaIn(url, LISTS).pipe(
    Stream.filter((item) => item.streamable !== false),
    Stream.take(MAX_LIST_TRACKS),
    Stream.interruptWhen(Effect.sleep(READING_TIME)),
    Stream.runForEach((item) =>
      Effect.sync(() => {
        tracks.push(toPageTrack(item));
      })
    ),
    // What was read before it broke off plays all the same.
    Effect.catch((error) =>
      tracks.length > 0 ? Effect.logWarning(error) : Effect.fail(error)
    )
  );
  return { list, tracks };
});

type ChosenStream = { format: PlatformStreamFormat; url: string };

/**
 * The address that a page can read an episode from. Recordings on a station's
 * own server that no other site may read come through Radio's. HLS goes
 * first: Mixcloud's has three times the bit rate of its files.
 */
export function streamOf(
  { audio = [], primary }: MediaDelivery,
  page: string
): ChosenStream {
  const formats: StreamFormat[] = [...(primary ? [primary] : []), ...audio];
  const readable = formats.filter(isWebAudioCapableFormat);
  const chosen =
    readable.find(({ protocol }) => protocol === "hls") ?? readable[0];
  return chosen
    ? {
        format: chosen.protocol === "hls" ? "hls" : "progressive",
        url: chosen.url,
      }
    : {
        format: "progressive",
        url: `${EPISODE_RELAY_PATH}?${new URLSearchParams({ url: page })}`,
      };
}

/** An episode, and where it plays from. */
export const readEpisode = Effect.fn("radio.readEpisode")(function* (
  url: string
) {
  const delivery = yield* Radio.getMedia(url);
  return { item: delivery.item, stream: streamOf(delivery, url) };
});
