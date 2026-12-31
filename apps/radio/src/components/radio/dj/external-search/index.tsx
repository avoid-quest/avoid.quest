// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers

import { Button, cn } from "@avoid.quest/ui";
import { useEffect, useRef, useState } from "react";

import type { Radio } from "@/lib/audio";
import { detectPlatformFromUrl } from "@/lib/external-url/detect";
import { useDjTrackLoad } from "@/lib/hooks/use-dj-track-load";
import { loadSearchSource, loadStreamStation } from "@/lib/node-source-loaders";
import { isListLink, pastedLink } from "@/lib/platform-url-policy";
import type {
  SourceSearchPlatform as SearchPlatform,
  SourceSearchResult as UnifiedSearchResult,
} from "@/lib/source-search-workflow";
import { arrivingRadio } from "@/lib/stores/deck-arrival-store";
import type { ShowArrival } from "@/lib/stores/deck-arrival-store";

import { InlineError } from "../../inline-error";
import { SearchInput } from "./search-input";
import { SearchResults } from "./search-results";
import { SourceList } from "./source-list";
import type { OpenedList } from "./source-list";

type ExternalSearchProps = {
  mode?: "dj" | "node";
  radios?: readonly Radio[];
  children?: React.ReactNode;
  onLoad: (radio: Radio) => void | Promise<void>;
  onPlatformChange?: (platform: SearchPlatform) => void;
  onSearchChange?: () => () => boolean;
  onCancel?: () => void;
  /** Shows a pick where it goes while it loads. */
  onArriving?: ShowArrival;
  initialPlatform?: SearchPlatform;
  /**
   * Whether the search shows its own platform select. Off where the caller
   * picks the platform with its own control, e.g. Node's Track chips.
   */
  showPlatform?: boolean;
  /**
   * Optional handoff for direct station links. Otherwise station intake
   * validates and loads the link through the shared search surface.
   */
  onOtherLink?: (url: string) => void;
};

type ExternalSearchContentProps = Omit<
  ExternalSearchProps,
  "initialPlatform"
> & {
  presetPlatform?: SearchPlatform;
};

/** The results that are shown keep their places, and the ones that come late go below them. */
function inPlace(
  shown: readonly UnifiedSearchResult[],
  next: readonly UnifiedSearchResult[],
  pickedId: string | null
): UnifiedSearchResult[] {
  const byId = new Map(next.map((result) => [result.id, result]));
  const kept = shown.flatMap(
    (result) => byId.get(result.id) ?? (result.id === pickedId ? result : [])
  );
  const keptIds = new Set(kept.map(({ id }) => id));
  const late = next.filter(({ id }) => !keptIds.has(id));
  const isFreed = shown[0]?.isPending && kept[0]?.id !== shown[0].id;
  if (!isFreed) {
    return [...kept, ...late];
  }
  // No show has that name. Another result stands there instead, so that the
  // rows below stay where they are.
  const filling = late.shift() ?? kept.pop();
  return [...(filling ? [filling] : []), ...kept, ...late];
}

/** "aphextwin.bandcamp.com/album/syro": all that is known of a link before it loads. */
const shortLink = (link: string) =>
  link.replace(/^https?:\/\/(?:www\.)?/iu, "").replace(/[?#].*$/u, "");

function SearchFooter({
  isLoading,
  onCancel,
}: {
  isLoading: boolean;
  onCancel: (() => void) | undefined;
}) {
  return isLoading || onCancel ? (
    <div className="border-border-subtle text-muted-foreground flex shrink-0 items-center justify-between gap-2 border-t pt-2 text-xs">
      {isLoading ? <span>Loading link…</span> : null}
      {onCancel ? (
        <Button
          className="ml-auto"
          onClick={onCancel}
          size="sm"
          variant="ghost"
        >
          Cancel
        </Button>
      ) : null}
    </div>
  ) : null;
}

function ExternalSearchContent({
  mode,
  children,
  radios,
  onLoad,
  onCancel,
  presetPlatform,
  showPlatform,
  onOtherLink,
  onPlatformChange,
  onSearchChange,
  onArriving,
}: ExternalSearchContentProps) {
  const [selectedPlatform, setSelectedPlatform] = useState<SearchPlatform>(
    presetPlatform ?? "all"
  );
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<UnifiedSearchResult[]>([]);
  const [hasSearched, setHasSearched] = useState(false);
  // The list that is open, and those that it was opened from.
  const [lists, setLists] = useState<readonly OpenedList[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [bandcampFilter, setBandcampFilter] = useState<"" | "t" | "a">("t");
  const [youtubeFilter, setYoutubeFilter] = useState<"songs" | "videos">(
    "songs"
  );
  const platform = selectedPlatform;
  // Links and results resolve independently; only the latest pick may load,
  // and a new search or filter drops a pending one.
  const latestPick = useRef<"link" | "result" | "stream" | null>(null);
  const streamGeneration = useRef(0);
  const sourceRequest = useRef<(() => boolean) | undefined>(undefined);
  const isCurrentPick = () => sourceRequest.current?.() ?? true;
  // Counts the picks that were stopped; the rows of a stopped one start anew.
  const [stops, setStops] = useState(0);
  const endArrival = useRef<(() => void) | null>(null);
  // A row loads its own pick, so it stays until that is done.
  const pickedId = useRef<string | null>(null);
  const settle = () => {
    pickedId.current = null;
    endArrival.current?.();
    endArrival.current = null;
  };
  const showArriving = (radio: Radio) => {
    settle();
    endArrival.current =
      onArriving?.(radio, () => {
        dropPick();
        setStops((count) => count + 1);
      }) ?? null;
  };
  const [isLoadingStream, setIsLoadingStream] = useState(false);

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- a pick on its way to the deck, which ends with the search
  useEffect(
    () => () => {
      latestPick.current = null;
      streamGeneration.current += 1;
      endArrival.current?.();
    },
    []
  );

  const clearResults = () => {
    dropPick();
    sourceRequest.current = onSearchChange?.();
    setError(null);
    setResults([]);
    setLists([]);
    setHasSearched(false);
    setIsSearching(false);
  };

  const handlePlatformChange = (nextPlatform: SearchPlatform) => {
    clearResults();
    setSelectedPlatform(nextPlatform);
    onPlatformChange?.(nextPlatform);
  };

  const handleBandcampFilterChange = (filter: "" | "t" | "a") => {
    clearResults();
    setBandcampFilter(filter);
  };

  const handleYoutubeFilterChange = (filter: "songs" | "videos") => {
    clearResults();
    setYoutubeFilter(filter);
  };
  const handleError = (message: string) => {
    dropPick();
    setError(message);
    setResults([]);
  };
  const handleResults = (nextResults: UnifiedSearchResult[]) => {
    setError(null);
    const picked = pickedId.current;
    setResults((shown) => inPlace(shown, nextResults, picked));
    setHasSearched(true);
  };

  const {
    cancel: cancelLink,
    isPending: isLoadingLink,
    mutate: loadLink,
  } = useDjTrackLoad({
    mode,
    onError: (message) => {
      if (latestPick.current === "link" && isCurrentPick()) {
        setError(message);
        settle();
      }
    },
    onLoad: async (radio) => {
      if (latestPick.current === "link" && isCurrentPick()) {
        const mine = endArrival.current;
        const end = () => {
          // A pick made meanwhile has its own.
          if (endArrival.current === mine) {
            settle();
          }
        };
        try {
          await onLoad(radio);
        } catch (cause: unknown) {
          end();
          throw cause;
        }
        end();
      }
    },
  });
  /** Nobody waits for the last pick any more. */
  const dropPick = () => {
    latestPick.current = null;
    streamGeneration.current += 1;
    setIsLoadingStream(false);
    cancelLink();
    settle();
  };
  /** A link that plays by itself, or all of a list. */
  const loadItemLink = (url: string, title = shortLink(url)) => {
    latestPick.current = "link";
    showArriving(arrivingRadio({ title }));
    loadLink(url);
  };
  const loadStationLink = (value: string) => {
    if (onOtherLink) {
      onOtherLink(value);
    } else {
      latestPick.current = "stream";
      const generation = streamGeneration.current;
      setIsLoadingStream(true);
      showArriving({ name: shortLink(value), streamUrl: "" });
      loadStreamStation(value, {
        isCurrent: () =>
          isCurrentPick() &&
          latestPick.current === "stream" &&
          generation === streamGeneration.current,
      })
        .then((loaded) => {
          if (
            !isCurrentPick() ||
            latestPick.current !== "stream" ||
            generation !== streamGeneration.current
          ) {
            return;
          }
          setIsLoadingStream(false);
          settle();
          if ("error" in loaded) {
            setError(loaded.error);
          } else {
            return onLoad(loaded.radio);
          }
        })
        .catch((cause: unknown) => {
          if (
            !isCurrentPick() ||
            latestPick.current !== "stream" ||
            generation !== streamGeneration.current
          ) {
            return;
          }
          setIsLoadingStream(false);
          settle();
          setError(
            cause instanceof Error ? cause.message : "Couldn’t load this stream"
          );
        });
    }
  };
  const handleDirectLink = (value: string) => {
    const link = pastedLink(value);
    if (!link) {
      return false;
    }
    clearResults();
    if (isListLink(link)) {
      setLists([{ title: shortLink(link), url: link }]);
    } else if (detectPlatformFromUrl(link)) {
      loadItemLink(link);
    } else {
      loadStationLink(link);
    }
    return true;
  };
  const openList = (list: OpenedList) => {
    dropPick();
    setError(null);
    setLists((open) => [...open, { title: list.title, url: list.url }]);
  };
  const closeList = () => {
    dropPick();
    setLists((open) => open.slice(0, -1));
  };
  const handleResultPick = (result: UnifiedSearchResult) => {
    showArriving(
      result.type === "station"
        ? { logoUrl: result.thumbnail, name: result.title, streamUrl: "" }
        : arrivingRadio({
            artist: result.artist,
            artwork: result.thumbnail,
            duration: result.duration,
            title: result.title,
          })
    );
    pickedId.current = result.id;
    streamGeneration.current += 1;
    sourceRequest.current = onSearchChange?.();
    latestPick.current = "result";
  };
  const handleResultLoad = async (radio: Radio) => {
    const generation = streamGeneration.current;
    const isCurrent = () =>
      latestPick.current === "result" &&
      generation === streamGeneration.current &&
      isCurrentPick();
    if (!isCurrent()) {
      return;
    }
    // Node callers own their source-slot request. DJ picks must enter the
    // session library before the deck loads them, just like pasted streams.
    if (mode === "node") {
      await onLoad(radio);
      return;
    }
    try {
      const loaded = await loadSearchSource(radio, {
        isCurrent,
        knownRadios: radios,
      });
      if (isCurrent()) {
        if ("error" in loaded) {
          setError(loaded.error);
        } else {
          await onLoad(loaded.radio);
        }
      }
    } catch (cause: unknown) {
      if (isCurrent()) {
        setError(
          cause instanceof Error ? cause.message : "Couldn’t load this source"
        );
      }
    }
    // Not left to its row, which a new search may have taken away.
    if (isCurrent()) {
      settle();
    }
  };

  const list = lists.at(-1);
  const hasStarted =
    hasSearched || isSearching || Boolean(error) || results.length > 0;
  const searchContextKey = [
    presetPlatform ?? "unlocked",
    platform,
    bandcampFilter,
    youtubeFilter,
  ].join(":");

  return (
    <div
      className={cn(
        "flex min-h-0 flex-1 flex-col gap-3 overflow-hidden py-2",
        mode === "node" && (list || results.length > 0) && "h-80 flex-initial"
      )}
    >
      <SearchInput
        bandcampFilter={bandcampFilter}
        locked={false}
        onBandcampFilterChange={handleBandcampFilterChange}
        onClearResults={clearResults}
        onDirectLink={handleDirectLink}
        onError={handleError}
        onPlatformChange={handlePlatformChange}
        onResults={handleResults}
        onSearchingChange={setIsSearching}
        onYoutubeFilterChange={handleYoutubeFilterChange}
        platform={platform}
        radios={radios}
        searchContextKey={searchContextKey}
        showPlatform={showPlatform}
        youtubeFilter={youtubeFilter}
      />

      {list && error ? <InlineError>{error}</InlineError> : null}
      {list ? (
        <SourceList
          isCurrentPick={isCurrentPick}
          isLoadingAll={isLoadingLink}
          key={`${stops}:${list.url}`}
          list={list}
          mode={mode}
          onBack={closeList}
          onLoad={handleResultLoad}
          onLoadAll={({ title, url }) => loadItemLink(url, title)}
          onOpen={openList}
          onPick={handleResultPick}
          onSettled={settle}
        />
      ) : null}
      {list || hasStarted ? null : children}
      {!list && (hasStarted || !children) ? (
        <SearchResults
          error={error}
          isSearching={isSearching}
          key={stops}
          isCurrentPick={isCurrentPick}
          mode={mode}
          onLoad={handleResultLoad}
          onOpen={openList}
          onPick={handleResultPick}
          onSettled={settle}
          results={results}
          showEmpty={hasSearched && !isSearching}
        />
      ) : null}

      <SearchFooter
        isLoading={isLoadingLink || isLoadingStream}
        onCancel={onCancel}
      />
    </div>
  );
}

export function ExternalSearch(props: ExternalSearchProps) {
  const presetPlatform =
    props.initialPlatform && props.initialPlatform !== "all"
      ? props.initialPlatform
      : undefined;

  return (
    <ExternalSearchContent
      key={presetPlatform ?? "unlocked"}
      mode={props.mode}
      onCancel={props.onCancel}
      onArriving={props.onArriving}
      onLoad={props.onLoad}
      onOtherLink={props.onOtherLink}
      onPlatformChange={props.onPlatformChange}
      onSearchChange={props.onSearchChange}
      presetPlatform={presetPlatform}
      radios={props.radios}
      showPlatform={props.showPlatform}
    >
      {props.children}
    </ExternalSearchContent>
  );
}
