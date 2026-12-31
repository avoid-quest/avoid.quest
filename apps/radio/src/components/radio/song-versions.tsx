// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers
import type { SongVersion } from "@avoid.quest/sources";
import { Button, Skeleton, Spinner } from "@avoid.quest/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import type { FoundSong } from "@/lib/collections/found-songs";
import {
  getPlatformSourceColor,
  PLATFORM_SOURCE_DEFINITIONS,
} from "@/lib/dj-library-sources";
import { formatPlatformDuration } from "@/lib/external-url/utils";
import { findVersions, platformOf } from "@/lib/found-songs/find-versions";
import { useIsSlow } from "@/lib/hooks/use-is-slow";
import type { SongResult } from "@/lib/stores/song-deck-store";

/** More only repeat the first ones. */
const MAX_VERSIONS = 6;
const FRESH_MS = 10 * 60 * 1000;

const platformName = (version: SongVersion) =>
  PLATFORM_SOURCE_DEFINITIONS.find(
    ({ pendingPlatform }) => pendingPlatform === platformOf(version)
  )?.radio.name ?? version.source;

/** Where a found song is on the platforms, each with one press to load it, paused. */
export function SongVersions({
  label = "Load",
  onLoad,
  song,
}: {
  label?: string;
  onLoad: (version: SongVersion, signal: AbortSignal) => Promise<SongResult>;
  song: FoundSong;
}) {
  const { artist, originalTitle, title } = song;
  const { data, isError, isFetching, refetch } = useQuery({
    // Offline it says so at once, instead of waiting without a word.
    networkMode: "always",
    queryFn: ({ signal }) =>
      findVersions({ artist, originalTitle, title }, signal),
    queryKey: ["song-versions", artist, title, originalTitle],
    // Online again it looks by itself, which "always" would turn off.
    refetchOnReconnect: true,
    refetchOnWindowFocus: false,
    retry: false,
    staleTime: FRESH_MS,
  });
  const isLooking = isFetching && !data;
  const isSlow = useIsSlow(isLooking);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  /** Tried here, and they didn't open. */
  const [refused, setRefused] = useState<readonly string[]>([]);
  // Only the latest press loads.
  const latest = useRef<AbortController | null>(null);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the version that loads, which nobody waits for once the song is closed
  useEffect(() => () => latest.current?.abort(), []);

  const handleLoad = async (version: SongVersion) => {
    latest.current?.abort();
    const attempt = new AbortController();
    latest.current = attempt;
    const { signal } = attempt;
    setLoadingId(version.id);
    const result = await onLoad(version, signal).catch(() => "refused");
    if (signal.aborted) {
      return;
    }
    if (result === "refused") {
      setRefused((ids) => [...ids, version.id]);
    }
    setLoadingId(null);
  };

  const status =
    (isError && !isLooking ? "Couldn't look for it." : null) ??
    (data?.length === 0 ? "Not found here." : null);

  return (
    <div className="pr-1.5 pb-2 pl-14 text-xs">
      {isLooking ? (
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- An output holds only text, and this holds rows.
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
            const name = platformName(version);
            const length = formatPlatformDuration(version.durationSec);
            return (
              <li className="flex h-8 items-center gap-2" key={version.id}>
                <span
                  aria-hidden="true"
                  className="size-1.5 shrink-0 rounded-full"
                  style={{
                    backgroundColor: getPlatformSourceColor(
                      platformOf(version) ?? null
                    ),
                  }}
                />
                <span className="shrink-0">{name}</span>
                <span
                  className="text-muted-foreground min-w-0 flex-1 truncate"
                  dir="auto"
                  title={version.creator?.name}
                >
                  {version.creator?.name}
                </span>
                <span className="text-muted-foreground text-2xs shrink-0 font-mono tabular-nums">
                  {length}
                </span>
                {refused.includes(version.id) ? (
                  <output className="text-muted-foreground shrink-0">
                    Doesn&apos;t play here
                  </output>
                ) : (
                  <Button
                    aria-label={`${label}: ${title} from ${name}${length ? `, ${length}` : ""}`}
                    className="min-w-14 shrink-0"
                    onClick={() => handleLoad(version)}
                    size="xs"
                    variant="outline"
                  >
                    {version.id === loadingId ? (
                      <Spinner className="size-3" />
                    ) : (
                      label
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
