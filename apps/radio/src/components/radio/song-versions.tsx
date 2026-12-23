// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers
import { Button, Skeleton, Spinner } from "@avoid.quest/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import type { Radio } from "@/lib/audio";
import type { FoundSong } from "@/lib/collections/found-songs";
import {
  getPlatformSourceColor,
  PLATFORM_SOURCE_DEFINITIONS,
} from "@/lib/dj-library-sources";
import { formatPlatformDuration } from "@/lib/external-url/utils";
import { findVersions, openVersion } from "@/lib/found-songs/find-versions";
import type { SongVersion } from "@/lib/found-songs/match-song";
import { useIsSlow } from "@/lib/hooks/use-is-slow";
import { arrivingRadio } from "@/lib/stores/deck-arrival-store";
import type { ShowArrival } from "@/lib/stores/deck-arrival-store";

/** More only repeat the first ones. */
const MAX_VERSIONS = 6;
const FRESH_MS = 10 * 60 * 1000;

const platformName = (platform: SongVersion["platform"]) =>
  PLATFORM_SOURCE_DEFINITIONS.find(
    ({ pendingPlatform }) => pendingPlatform === platform
  )?.radio.name ?? platform;

/** Where a found song is on the platforms, each with one press to load it, paused. */
export function SongVersions({
  blocked,
  onArriving,
  onLoad,
  onPick,
  song,
}: {
  /** Why nothing can be loaded now. */
  blocked?: string | null;
  /** Shows a version where it goes while it loads. */
  onArriving?: ShowArrival;
  onLoad: (radio: Radio) => void | Promise<unknown>;
  /** Tells of a press. What it returns says whether the version is still wanted once it is open. */
  onPick?: () => () => boolean;
  song: FoundSong;
}) {
  const { artist, title } = song;
  const { data, isError, isFetching, refetch } = useQuery({
    queryFn: ({ signal }) => findVersions({ artist, title }, signal),
    queryKey: ["song-versions", artist, title],
    refetchOnWindowFocus: false,
    retry: false,
    staleTime: FRESH_MS,
  });
  const isLooking = isFetching && !data;
  const isSlow = useIsSlow(isLooking);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  /** Tried here, and they didn't open. */
  const [refused, setRefused] = useState<readonly string[]>([]);
  // Only the latest press loads, and none once the song is closed.
  const latest = useRef<AbortController | null>(null);
  useEffect(() => () => latest.current?.abort(), []);

  const handleLoad = async ({ id, url, ...version }: SongVersion) => {
    const isWanted = onPick?.() ?? (() => true);
    latest.current?.abort();
    const attempt = new AbortController();
    latest.current = attempt;
    const { signal } = attempt;
    setLoadingId(id);
    const end = onArriving?.(
      arrivingRadio({ ...version, artwork: version.thumbnail }),
      () => {
        attempt.abort();
        setLoadingId(null);
      }
    );
    signal.addEventListener("abort", () => end?.());
    const opened = await openVersion(url, signal).catch(() => null);
    if (signal.aborted) {
      return;
    }
    if (!opened) {
      setRefused((ids) => [...ids, id]);
    } else if (isWanted()) {
      await onLoad(opened.radio);
    }
    if (!signal.aborted) {
      end?.();
      setLoadingId(null);
    }
  };

  const status =
    blocked ??
    (isError && !isLooking ? "Couldn't look for it." : null) ??
    (data?.length === 0 ? "Not found here." : null);

  return (
    <div className="pr-1.5 pb-2 pl-14 text-xs">
      {isLooking ? (
        <div role="status">
          <span className="sr-only">Looking for it…</span>
          {["a", "b", "c"].map((row) => (
            <div className="flex h-8 items-center gap-2" key={row}>
              {isSlow ? (
                <>
                  <Skeleton className="h-2.5 flex-1" />
                  <Skeleton className="h-6 w-14 shrink-0" />
                </>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
      {data && data.length > 0 ? (
        <ul>
          {data.slice(0, MAX_VERSIONS).map((version) => {
            const name = platformName(version.platform);
            const length = formatPlatformDuration(version.duration);
            return (
              <li className="flex h-8 items-center gap-2" key={version.id}>
                <span
                  aria-hidden="true"
                  className="size-1.5 shrink-0 rounded-full"
                  style={{
                    backgroundColor: getPlatformSourceColor(version.platform),
                  }}
                />
                <span className="shrink-0">{name}</span>
                <span
                  className="text-muted-foreground min-w-0 flex-1 truncate"
                  dir="auto"
                  title={version.artist}
                >
                  {version.artist}
                </span>
                <span className="text-muted-foreground text-2xs shrink-0 font-mono tabular-nums">
                  {length}
                </span>
                {refused.includes(version.id) ? (
                  <span
                    className="text-muted-foreground shrink-0"
                    role="status"
                  >
                    Doesn't play here
                  </span>
                ) : (
                  <Button
                    aria-label={`Load ${title} from ${name}${length ? `, ${length}` : ""}`}
                    className="min-w-14 shrink-0"
                    disabled={Boolean(blocked)}
                    onClick={() => handleLoad(version)}
                    size="xs"
                    variant="outline"
                  >
                    {version.id === loadingId ? (
                      <Spinner className="size-3" />
                    ) : (
                      "Load"
                    )}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
      <p
        aria-live="polite"
        className={status ? "text-muted-foreground py-1" : "sr-only"}
      >
        {status}
      </p>
      {isError && !isLooking ? (
        <Button onClick={() => refetch()} size="xs" variant="outline">
          Try again
        </Button>
      ) : null}
    </div>
  );
}
