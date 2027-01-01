import { findSong, openSong, Upstream } from "@avoid.quest/sources";
import type { KnownSong, SongSource, SongVersion } from "@avoid.quest/sources";
import { Effect, Option, Stream } from "effect";

import { abortReason } from "@/lib/abort";
import type { Radio } from "@/lib/audio";
import { externalPlatformSearchWorkflow } from "@/lib/hooks/use-external-search";
import { loadSourceUrl } from "@/lib/node-source-loaders";
import { loadPlatformItem } from "@/lib/platform-item-loader";
import type { UnifiedSearchResult } from "@/lib/platform-types";
import { runtime } from "@/lib/runtime";

const SEARCHES = [
  { id: "soundcloud", platform: "soundcloud" },
  { bandcampFilter: "t", id: "bandcamp", platform: "bandcamp" },
  { id: "youtube-songs", platform: "youtube", youtubeFilter: "songs" },
  { id: "youtube-videos", platform: "youtube", youtubeFilter: "videos" },
] as const;
const OPEN_TIMEOUT_MS = 6000;

export const platformOf = ({ source }: SongVersion) =>
  SEARCHES.find(({ id }) => id === source)?.platform;

async function openSilently(
  { streamFormat, streamUrl }: Radio,
  signal: AbortSignal
) {
  if (streamFormat === "hls") {
    const response = await fetch(streamUrl, { signal });
    if (!response.ok) {
      throw new Error("The stream is gone");
    }
    const playlist = await response.text();
    const parts = playlist.matchAll(/#EXTINF:(?<seconds>[\d.]+)/gu);
    return [...parts].reduce(
      (sum, match) => sum + Number(match.groups?.seconds),
      0
    );
  }
  const audio = new Audio();
  try {
    // oxlint-disable-next-line promise/avoid-new -- an audio element tells by events
    return await new Promise<number>((resolve, reject) => {
      signal.addEventListener("abort", () => reject(abortReason(signal)));
      audio.addEventListener("loadedmetadata", () => resolve(audio.duration));
      audio.addEventListener("error", () => reject(new Error("No sound")));
      audio.crossOrigin = "anonymous";
      audio.muted = true;
      audio.preload = "metadata";
      audio.src = streamUrl;
    });
  } finally {
    audio.removeAttribute("src");
    audio.load();
  }
}

type Opened = {
  readonly radio: Radio;
  readonly seconds: number;
};

export async function openVersion(
  url: string,
  signal: AbortSignal
): Promise<Opened | null> {
  const loaded = await loadSourceUrl(url, {
    loadItem: (itemUrl) => loadPlatformItem(itemUrl, { signal }),
  });
  signal.throwIfAborted();
  if ("error" in loaded) {
    return null;
  }
  const { radio } = loaded;
  const metadata = radio.platformMetadata;
  const known = metadata && "duration" in metadata ? metadata.duration : 0;
  if (metadata?.platform === "bandcamp" && known) {
    return { radio, seconds: known };
  }
  const late = new AbortController();
  const timer = setTimeout(() => late.abort(), OPEN_TIMEOUT_MS);
  try {
    const seconds = await openSilently(
      radio,
      AbortSignal.any([signal, late.signal])
    );
    return { radio, seconds };
  } catch {
    signal.throwIfAborted();
    return late.signal.aborted ? { radio, seconds: 0 } : null;
  } finally {
    clearTimeout(timer);
  }
}

const toUpload = ({
  artist,
  duration,
  thumbnail,
  type: _,
  ...result
}: UnifiedSearchResult) => ({
  ...result,
  creator: { name: artist },
  durationSec: duration,
  images: thumbnail ? [{ url: thumbnail }] : undefined,
  kind: "track" as const,
  type: "media" as const,
});

type OpenedVersion = {
  readonly item: { readonly durationSec: number };
  readonly radio: Radio;
};

const ask = <A>(work: (signal: AbortSignal) => Promise<A>) =>
  Effect.tryPromise({
    catch: (cause) => new Upstream({ message: String(cause) }),
    try: work,
  });

const SOURCES = SEARCHES.map(
  ({ id, ...search }): SongSource<OpenedVersion> => ({
    getMedia: (url) =>
      ask(async (signal) => {
        const opened = await openVersion(url, signal);
        if (!opened) {
          throw new Error("It doesn't play here");
        }
        return { item: { durationSec: opened.seconds }, radio: opened.radio };
      }),
    id,
    search: (query) =>
      ask(async (signal) => {
        const results = await externalPlatformSearchWorkflow.search(
          { ...search, query },
          signal
        );
        return {
          items: results.map((result) => ({ ...toUpload(result), source: id })),
        };
      }),
  })
);

export const findVersions = (
  { artist, originalTitle, title }: KnownSong,
  signal: AbortSignal
): Promise<readonly SongVersion[]> =>
  runtime.runPromise(
    findSong({ artist, originalTitle, title }, SOURCES).pipe(
      Stream.runLast,
      Effect.map(Option.getOrElse(() => []))
    ),
    { signal }
  );

export const loadBestVersion = (
  { artist, originalTitle, title }: KnownSong,
  signal: AbortSignal
): Promise<Radio | null> =>
  runtime.runPromise(
    openSong({ artist, originalTitle, title }, SOURCES).pipe(
      Effect.map(({ media }) => media.radio),
      Effect.catchTags({ NotFound: () => Effect.succeed(null) })
    ),
    { signal }
  );
