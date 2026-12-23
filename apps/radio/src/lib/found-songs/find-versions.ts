import type { Radio } from "@/lib/audio";
import { externalPlatformSearchWorkflow } from "@/lib/hooks/use-external-search";
import { loadSourceUrl } from "@/lib/node-source-loaders";
import type { UnifiedSearchResult } from "@/lib/platform-types";

import { sameLength, songQuery, songVersions } from "./match-song";
import type { KnownSong, SongVersion } from "./match-song";

/** Where single songs are. Of equals, the one that plays most reliably goes first. */
const PLATFORMS = ["soundcloud", "bandcamp", "youtube"] as const;
const SEARCH_TIMEOUT_MS = 8000;
/** Most answers are there by then. The slow ones only count when the others don't help. */
const QUICK_SEARCH_MS = 2000;
const OPEN_TIMEOUT_MS = 6000;
/** Tried at once: the best one can be gone, or its server down. */
const TRIES_PER_PLATFORM = 2;

const within = <T>(ms: number, work: Promise<T>): Promise<T> =>
  Promise.race([
    work,
    new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error("It took too long")), ms);
    }),
  ]);

type Answer = { readonly results?: UnifiedSearchResult[] };

/** Asks every platform, and tells which versions are there after `ms`, the best first. */
function searchVersions(song: KnownSong, signal: AbortSignal) {
  const query = songQuery(song);
  const answers: Answer[] = [];
  const all = Promise.all(
    PLATFORMS.map(async (platform, index) => {
      answers[index] = {};
      try {
        answers[index] = {
          results: await externalPlatformSearchWorkflow.search(
            { bandcampFilter: "t", platform, query },
            signal
          ),
        };
      } catch {
        // One that is down doesn't hold the others up.
      }
    })
  );
  return async (ms: number) => {
    await within(ms, all).catch(() => undefined);
    signal.throwIfAborted();
    return {
      isAnswered: answers.some(({ results }) => results),
      versions: songVersions(
        song,
        answers.flatMap(({ results = [] }) => results)
      ),
    };
  };
}

/** The versions of a song on the platforms Radio plays, the best first. Rejects when none answers. */
export async function findVersions(
  song: KnownSong,
  signal: AbortSignal
): Promise<SongVersion[]> {
  const { isAnswered, versions } = await searchVersions(
    song,
    signal
  )(SEARCH_TIMEOUT_MS);
  if (!isAnswered) {
    throw new Error("No platform answered the search");
  }
  return versions;
}

/** Opens a stream without a sound. Tells how long it is, and rejects when it doesn't play here. */
async function openSilently(
  { streamFormat, streamUrl }: Radio,
  signal: AbortSignal
) {
  if (streamFormat === "hls") {
    const response = await fetch(streamUrl, { signal });
    if (!response.ok) {
      throw new Error("The stream is gone");
    }
    const parts = (await response.text()).matchAll(/#EXTINF:([\d.]+)/g);
    return [...parts].reduce((sum, [, seconds]) => sum + Number(seconds), 0);
  }
  const audio = new Audio();
  try {
    return await new Promise<number>((resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason));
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
  /** How long it is, or 0 where the browser doesn't say before Play is pressed. */
  readonly seconds: number;
};

/** Loads a version, or `null` when it doesn't play. Rejects once `signal` stops it. */
export async function openVersion(
  url: string,
  signal: AbortSignal
): Promise<Opened | null> {
  const loaded = await loadSourceUrl(url);
  signal.throwIfAborted();
  if ("error" in loaded) {
    return null;
  }
  const { radio } = loaded;
  const metadata = radio.platformMetadata;
  const known = metadata && "duration" in metadata ? metadata.duration : 0;
  if (metadata?.platform === "bandcamp" && known) {
    // Its relay has sent the first bytes already.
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
    // Some phones open nothing before Play is pressed.
    return late.signal.aborted ? { radio, seconds: 0 } : null;
  } finally {
    clearTimeout(timer);
  }
}

const isOneOf = (lengths: readonly number[], seconds: number) =>
  lengths.some((length) => sameLength(length, seconds));

/** The best version of a song that surely is it and plays, or `null`. */
export async function loadBestVersion(
  song: KnownSong,
  signal: AbortSignal
): Promise<Radio | null> {
  const versionsAfter = searchVersions(song, signal);
  /** Stops the others once one is found. */
  const others = new AbortController();
  const opens = AbortSignal.any([signal, others.signal]);
  const tried = new Set<string>();
  /** They play, but nobody has confirmed how long they are. */
  let likely: Opened[] = [];
  for (const ms of [QUICK_SEARCH_MS, SEARCH_TIMEOUT_MS]) {
    // biome-ignore lint/performance/noAwaitInLoops: the slow answers only when the quick ones don't help
    const { isAnswered, versions } = await versionsAfter(ms);
    if (!isAnswered && ms === SEARCH_TIMEOUT_MS) {
      throw new Error("No platform answered the search");
    }
    const lengths = versions.flatMap(({ duration }) =>
      duration ? [duration] : []
    );
    const certain = versions.filter(({ isCertain }) => isCertain);
    const tries = new Set(
      PLATFORMS.flatMap((name) =>
        certain
          .filter(({ platform }) => platform === name)
          .slice(0, TRIES_PER_PLATFORM)
      )
    );
    const attempts = certain
      .filter((version) => tries.has(version) && !tried.has(version.id))
      .map((version) => {
        tried.add(version.id);
        return {
          // Bandcamp's search says no length, so it has to be one of the others'.
          known: version.duration ? [version.duration] : lengths,
          opening: openVersion(version.url, opens).catch(() => null),
        };
      });
    likely = likely.filter(
      ({ seconds }) =>
        !(seconds && lengths.length > 0) || isOneOf(lengths, seconds)
    );
    for (const { known, opening } of attempts) {
      const opened = await opening;
      signal.throwIfAborted();
      if (opened && isOneOf(known, opened.seconds)) {
        others.abort();
        return opened.radio;
      }
      if (opened && !(opened.seconds && known.length > 0)) {
        likely.push(opened);
      }
    }
  }
  return likely[0]?.radio ?? null;
}
