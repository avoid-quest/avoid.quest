import { Web } from "@avoid.quest/sources/web";
import { Effect } from "effect";

export type StationPage = {
  description: string;
  logoUrl: string;
  name: string;
  /** What plays on the page, best first. Many players only appear once a page's scripts run. */
  streams: { label: string; url: string }[];
};

/** What a station's web page says of it. */
export const readStationPage = Effect.fnUntraced(function* (url: string) {
  const playing = yield* Web.getMedia(url).pipe(
    Effect.catchTags({
      PlaybackUnavailable: ({ item }) =>
        Effect.succeed({ audio: undefined, item }),
    })
  );
  const item = playing.item ?? (yield* Web.get(url));
  return {
    description: item.description ?? "",
    logoUrl: item.images?.[0]?.url ?? "",
    name: item.title,
    streams: (playing.audio ?? []).map((format) => ({
      label: [format.protocol.toUpperCase(), format.mimeType, format.url]
        .filter(Boolean)
        .join(" · "),
      url: format.url,
    })),
  } satisfies StationPage;
});
