import { listAny, resolveAny } from "@avoid.quest/sources";
import type {
  MediaDelivery,
  SourceItem,
  StreamFormat,
} from "@avoid.quest/sources";
import { Bandcamp } from "@avoid.quest/sources/bandcamp";
import { Mixcloud } from "@avoid.quest/sources/mixcloud";
import { Radio } from "@avoid.quest/sources/radio";
import { SoundCloud } from "@avoid.quest/sources/soundcloud";
import { Spotify } from "@avoid.quest/sources/spotify";
import { Effect } from "effect";

import { coverOf } from "@/lib/cover";
import { EPISODE_RELAY_PATH } from "@/lib/episode-relay-path";
import type {
  OpenedList,
  PlatformStreamFormat,
  SourceListPage,
} from "@/lib/platform-types";
import { isWebAudioCapableFormat } from "@/lib/platform-url-policy";
import { toListEntry, toSearchResult, typeOf } from "@/lib/source-result";

const LISTS = [Radio, Bandcamp, SoundCloud, Mixcloud, Spotify];

export const searchShows = Effect.fn("radio.searchShows")(function* (
  query: string
) {
  const page = yield* Radio.search(query, { limit: 20 });
  return page.items.flatMap(toSearchResult);
});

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

const firstOf = (list: SourceItem) =>
  list.type === "collection" ? list.items?.[0] : undefined;

export const openList = Effect.fn("radio.openList")(function* (url: string) {
  const about = yield* resolveAny(url, LISTS);
  const page = yield* readList(url);
  return {
    ...(about.creator?.name ? { artist: about.creator.name } : {}),
    ...coverOf(about.images ? about : firstOf(about)),
    page,
    title: about.title,
    type: typeOf(about),
    url: about.url,
  } satisfies OpenedList;
});

type ChosenStream = { format: PlatformStreamFormat; url: string };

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

export const readEpisode = Effect.fn("radio.readEpisode")(function* (
  url: string
) {
  const delivery = yield* Radio.getMedia(url);
  return { item: delivery.item, stream: streamOf(delivery, url) };
});
