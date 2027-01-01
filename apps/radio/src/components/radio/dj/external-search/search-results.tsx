// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers

import { cn, ScrollArea, Spinner } from "@avoid.quest/ui";
import { ChevronRightIcon, MusicIcon, PlayIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { Radio } from "@/lib/audio";
import { getPlatformSourceColor } from "@/lib/dj-library-sources";
import { formatPlatformDuration } from "@/lib/external-url/utils";
import { useDjTrackLoad } from "@/lib/hooks/use-dj-track-load";
import { useHasEnteredViewport } from "@/lib/hooks/use-has-entered-viewport";
import { useIsSlow } from "@/lib/hooks/use-is-slow";
import type { SourceSearchResult as UnifiedSearchResult } from "@/lib/source-search-workflow";

import { EmptyHint } from "../../empty-hint";
import { InlineError } from "../../inline-error";
import {
  StationRowSkeleton,
  StationRowSkeletons,
} from "../../radio-loading-skeleton";
import {
  StationRowSubtitle,
  StationRowText,
  stationRowButtonOnlyClassName,
} from "../../station-row";

type SearchResultsProps = {
  mode?: "dj" | "node";
  error: string | null;
  /** What an empty list says; a search has its own words. */
  emptyLabel?: string;
  /** Below the rows: more of a long list. */
  footer?: React.ReactNode;
  label?: string;
  onLoad: (radio: Radio) => void | Promise<void>;
  isSearching?: boolean;
  /** Called with an album, a show or another list, which opens. */
  onOpen?: (result: UnifiedSearchResult) => void;
  /** Called when a result is picked, before it resolves. */
  onPick?: (result: UnifiedSearchResult) => void;
  /** Called once a pick is loaded, or isn't. */
  onSettled?: () => void;
  isCurrentPick?: () => boolean;
  results: UnifiedSearchResult[];
  showEmpty?: boolean;
};

const PLATFORM_LABELS = {
  bandcamp: "BC",
  local: "FM",
  mixcloud: "MC",
  "radio-browser": "RB",
  "radio-shows": "RS",
  radiogarden: "RG",
  soundcloud: "SC",
  spotify: "SP",
  youtube: "YT",
};

const DAY = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
  year: "numeric",
});

/** "24 Sept 2026"; null for what isn't a date. */
function dayOf(isoDate: string | undefined): string | null {
  const time = isoDate ? Date.parse(isoDate) : Number.NaN;
  return Number.isNaN(time) ? null : DAY.format(time);
}

/**
 * Its cover, while the row is on the screen. One that nobody waits for any
 * more is dropped: thirty of them from a station's own server kept the sound
 * of the episode that was picked waiting for ten seconds.
 */
function RowCover({ url }: { url: string | undefined }) {
  const { elementRef, hasEnteredViewport } =
    useHasEnteredViewport<HTMLDivElement>();
  const picture = useRef<HTMLImageElement>(null);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the download of the cover, which ends when the row goes
  useEffect(() => {
    const image = picture.current;
    if (!(image && url && hasEnteredViewport)) {
      return;
    }
    image.src = url;
    return () => {
      image.removeAttribute("src");
    };
  }, [hasEnteredViewport, url]);
  return (
    <div
      className="relative flex size-full items-center justify-center"
      ref={elementRef}
    >
      <MusicIcon className="text-muted-foreground size-4" />
      {url && hasEnteredViewport ? (
        <img
          alt=""
          className="absolute inset-0 size-full object-cover"
          decoding="async"
          fetchPriority="low"
          height={40}
          ref={picture}
          width={40}
        />
      ) : null}
    </div>
  );
}

function ResultItem({
  mode,
  result,
  onLoad,
  onOpen,
  onPick,

  isCurrentPick,
  onError,
  isDisabled,
  isLoading,
  onLoadingChange,
}: {
  mode?: "dj" | "node";
  result: UnifiedSearchResult;
  onLoad: (radio: Radio) => void | Promise<void>;
  onOpen?: (result: UnifiedSearchResult) => void;
  onPick?: (result: UnifiedSearchResult) => void;
  isCurrentPick?: () => boolean;
  onError: (message: string) => void;
  isDisabled: boolean;
  isLoading: boolean;
  onLoadingChange: (loading: boolean) => void;
}) {
  const mounted = useRef<boolean>(true);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- a load that outlives its row, and then has nobody to tell
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const finishLoad = async (radio: Radio) => {
    try {
      onError("");
      if (mode === "node") {
        // Node owns source preparation and allows a newer pick to supersede it.
        void onLoad(radio);
      } else {
        await onLoad(radio);
      }
    } catch (cause: unknown) {
      if (mounted.current && isCurrentPick?.() !== false) {
        onError(
          cause instanceof Error ? cause.message : "Couldn’t load this source"
        );
      }
    }
    if (mounted.current) {
      onLoadingChange(false);
    }
  };
  const { mutate: loadItem, isPending } = useDjTrackLoad({
    mode,
    onError: (message) => {
      if (isCurrentPick?.() !== false) {
        onError(message);
      }
      onLoadingChange(false);
    },
    onLoad: finishLoad,
  });

  const opens = result.isList === true && onOpen !== undefined;
  const handleClick = () => {
    onError("");
    if (opens) {
      onOpen(result);
      return;
    }
    onLoadingChange(true);
    onPick?.(result);
    if (result.radio) {
      void finishLoad(result.radio);
    } else {
      loadItem(result.url);
    }
  };

  const platformColor = getPlatformSourceColor(
    result.platform === "local" || result.platform === "radio-browser"
      ? "external"
      : result.platform
  );
  const platformLabel = PLATFORM_LABELS[result.platform];
  const showLoading = isPending || isLoading;

  return (
    <button
      className={cn(stationRowButtonOnlyClassName, "disabled:opacity-50")}
      disabled={isDisabled}
      onClick={handleClick}
      type="button"
    >
      <div className="border-border/70 bg-muted relative size-10 shrink-0 overflow-hidden rounded-sm border">
        <RowCover key={result.thumbnail} url={result.thumbnail} />
        <div
          className="text-2xs text-on-media absolute bottom-0 left-0 px-1 font-mono font-bold"
          style={{ backgroundColor: platformColor }}
        >
          {platformLabel}
        </div>
      </div>

      <StationRowText title={result.title}>
        <StationRowSubtitle>
          {[
            result.artist,
            dayOf(result.publishedAt),
            result.duration ? formatPlatformDuration(result.duration) : null,
            // What plays at once needs no name: Mixcloud calls a recording a show, too.
            result.isList || result.type === "station" ? result.type : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </StationRowSubtitle>
      </StationRowText>

      {showLoading ? (
        <span className="text-muted-foreground shrink-0">
          <Spinner className="size-3.5" />
        </span>
      ) : null}
      {opens ? (
        <ChevronRightIcon className="text-muted-foreground size-3.5 shrink-0" />
      ) : null}
      {showLoading || opens ? null : (
        <PlayIcon className="text-muted-foreground/0 group-hover:text-muted-foreground size-3.5 shrink-0 transition-colors" />
      )}
    </button>
  );
}

function ManagedResultItem({
  mode,
  result,
  loadingId,
  onLoad,
  onOpen,
  onPick,
  isCurrentPick,
  onError,
  onLoadingIdChange,
}: {
  mode?: "dj" | "node";
  result: UnifiedSearchResult;
  loadingId: string | null;
  onLoad: (radio: Radio) => void | Promise<void>;
  onOpen?: (result: UnifiedSearchResult) => void;
  onPick?: (result: UnifiedSearchResult) => void;
  isCurrentPick?: () => boolean;
  onError: (message: string) => void;
  onLoadingIdChange: (id: string | null) => void;
}) {
  const handleLoadingChange = (loading: boolean) =>
    onLoadingIdChange(loading ? result.id : null);

  return (
    <ResultItem
      isCurrentPick={isCurrentPick}
      isDisabled={loadingId !== null}
      isLoading={loadingId === result.id}
      mode={mode}
      onError={onError}
      onLoad={onLoad}
      onLoadingChange={handleLoadingChange}
      onOpen={onOpen}
      onPick={onPick}
      result={result}
    />
  );
}

export function SearchResults({
  mode,
  emptyLabel = "Nothing found. Try another search or platform.",
  error,
  footer,
  label = "Search results",
  onLoad,
  onOpen,
  onPick,
  onSettled,
  isCurrentPick,
  isSearching = false,
  results,
  showEmpty = false,
}: SearchResultsProps) {
  const isSlow = useIsSlow(isSearching && results.length === 0);
  const handleLoadingIdChange = (id: string | null) => {
    setLoadingId(id);
    if (id === null) {
      onSettled?.();
    }
  };
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Row callbacks stop on unmount, so release their parent loading lock here.
  if (
    loadingId !== null &&
    (error || !results.some((result) => result.id === loadingId))
  ) {
    setLoadingId(null);
  }

  if (error) {
    return <InlineError>{error}</InlineError>;
  }

  if (isSlow) {
    return <StationRowSkeletons />;
  }

  if (results.length === 0) {
    return showEmpty ? <EmptyHint>{emptyLabel}</EmptyHint> : null;
  }

  return (
    <div className="nowheel contents">
      <ScrollArea
        aria-label={label}
        className="min-h-0 flex-1"
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The scroll area says that it's only presentation, unless it gets a role.
        role="region"
      >
        <div className="space-y-2">
          {!!loadError?.trim() && <InlineError>{loadError}</InlineError>}

          <div className="flex w-0 min-w-full flex-col gap-1">
            {results.map((result) =>
              result.isPending ? (
                <StationRowSkeleton key={result.id} />
              ) : (
                <ManagedResultItem
                  isCurrentPick={isCurrentPick}
                  key={result.id}
                  loadingId={loadingId}
                  mode={mode}
                  onError={setLoadError}
                  onLoad={onLoad}
                  onLoadingIdChange={handleLoadingIdChange}
                  onOpen={onOpen}
                  onPick={onPick}
                  result={result}
                />
              )
            )}
          </div>
          {footer}
        </div>
      </ScrollArea>
    </div>
  );
}
