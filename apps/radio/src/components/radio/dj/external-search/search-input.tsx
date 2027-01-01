// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers

import {
  Button,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@avoid.quest/ui";
import { useLayoutEffect, useState } from "react";

import type { Radio } from "@/lib/audio";
import { getPlatformSourceColor } from "@/lib/dj-library-sources";
import { useExternalSearch } from "@/lib/hooks/use-external-search";
import type {
  SourceSearchPlatform as SearchPlatform,
  SourceSearchResult as UnifiedSearchResult,
} from "@/lib/source-search-workflow";

import { SearchField } from "../../search-field";
import { createSearchRequestGuard } from "./search-request-guard";

type SearchInputProps = {
  radios?: readonly Radio[];
  platform: SearchPlatform;
  onPlatformChange: (platform: SearchPlatform) => void;
  bandcampFilter: "" | "t" | "a";
  onBandcampFilterChange: (filter: "" | "t" | "a") => void;
  onClearResults: () => void;
  onError: (message: string) => void;
  onResults: (results: UnifiedSearchResult[]) => void;
  onSearchingChange?: (searching: boolean) => void;
  youtubeFilter: "songs" | "videos";
  onYoutubeFilterChange: (filter: "songs" | "videos") => void;
  searchContextKey: string;
  locked?: boolean;
  /**
   * Whether the platform select (or the locked platform's badge) shows.
   * Off where the caller picks the platform itself, e.g. Node's chips.
   */
  showPlatform?: boolean;
  /** Return true when the query was handled as a direct link. */
  onDirectLink?: (url: string) => boolean;
};

const PLATFORM_LABELS: Record<SearchPlatform, string> = {
  all: "All sources",
  bandcamp: "Bandcamp",
  local: "Station library",
  mixcloud: "Mixcloud",
  "radio-browser": "Radio Browser",
  "radio-shows": "Radio shows",
  radiogarden: "Radio Garden",
  soundcloud: "SoundCloud",
  youtube: "YouTube",
};

const PLATFORM_OPTIONS = [
  "radio-shows",
  "bandcamp",
  "mixcloud",
  "radiogarden",
  "radio-browser",
  "local",
  "soundcloud",
  "youtube",
] as const satisfies SearchPlatform[];

function isSearchPlatform(value: string): value is SearchPlatform {
  return value in PLATFORM_LABELS;
}

function PlatformDot({ platform }: { platform: SearchPlatform }) {
  return (
    <span
      className="size-2 shrink-0 rounded-full"
      style={{
        backgroundColor: getPlatformSourceColor(
          platform === "all" ||
            platform === "local" ||
            platform === "radio-browser"
            ? "external"
            : platform
        ),
      }}
    />
  );
}

export function SearchInput({
  platform,
  radios,
  onPlatformChange,
  bandcampFilter,
  onBandcampFilterChange,
  onClearResults,
  onError,
  onResults,
  onSearchingChange,
  youtubeFilter,
  onYoutubeFilterChange,
  searchContextKey,
  locked,
  showPlatform = true,
  onDirectLink,
}: SearchInputProps) {
  const [query, setQuery] = useState("");
  const { mutate: search, isPending, reset } = useExternalSearch();
  // oxlint-disable-next-line react/hook-use-state -- It's made once and never set.
  const [requestGuard] = useState(createSearchRequestGuard);

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the search that runs, which ends when another platform or filter is chosen
  useLayoutEffect(() => {
    requestGuard.setContext(searchContextKey);
    reset();
    return () => requestGuard.invalidate();
  }, [requestGuard, reset, searchContextKey]);

  const handleSubmit = (event: React.SubmitEvent) => {
    event.preventDefault();
    if (isPending || !query.trim()) {
      return;
    }
    requestGuard.invalidate();
    if (onDirectLink?.(query.trim())) {
      setQuery("");
      return;
    }
    onClearResults();
    onSearchingChange?.(true);
    const isCurrentRequest = requestGuard.begin(searchContextKey);
    search(
      {
        bandcampFilter: platform === "bandcamp" ? bandcampFilter : undefined,
        knownStations: radios,
        onProgress: (results) => {
          if (isCurrentRequest()) {
            onResults(results);
          }
        },
        platform,
        query: query.trim(),
        youtubeFilter: platform === "youtube" ? youtubeFilter : undefined,
      },
      {
        onError: (error) => {
          if (isCurrentRequest()) {
            onSearchingChange?.(false);
            onError(error.message);
          }
        },
        onSuccess: (results) => {
          if (isCurrentRequest()) {
            onSearchingChange?.(false);
            onResults(results);
          }
        },
      }
    );
  };
  const handlePlatformChange = (value: string | null) => {
    if (value !== null && isSearchPlatform(value)) {
      onPlatformChange(value);
    }
  };
  const handleQueryChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    requestGuard.invalidate();
    reset();
    onClearResults();
    setQuery(event.target.value);
  };
  const handleBandcampFilterChange = (value: string | null) => {
    if (value === "all") {
      onBandcampFilterChange("");
    } else if (value === "t" || value === "a") {
      onBandcampFilterChange(value);
    }
  };
  const handleYoutubeFilterChange = (value: string | null) => {
    if (value === "songs" || value === "videos") {
      onYoutubeFilterChange(value);
    }
  };

  const platformControl = locked ? (
    <div className="border-input dark:bg-input/30 flex h-8 w-30 shrink-0 items-center gap-1.5 rounded-md border px-3 text-xs">
      <PlatformDot platform={platform} />
      <span className="truncate">{PLATFORM_LABELS[platform]}</span>
    </div>
  ) : (
    <Select onValueChange={handlePlatformChange} value={platform}>
      <SelectTrigger
        aria-label="Platform"
        // oxlint-disable-next-line shadcn/no-restyle -- kit: a small SelectTrigger has words of 14 px; this one stands beside a search, as quiet as the words below it. `text-xs` at this height would replace this.
        className="w-full shrink-0 text-xs"
        size="sm"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          <SelectLabel>Search</SelectLabel>
          <SelectItem value="all">All sources</SelectItem>
        </SelectGroup>
        <SelectGroup>
          <SelectLabel>One source</SelectLabel>
          {PLATFORM_OPTIONS.map((option) => (
            <SelectItem key={option} value={option}>
              <span className="flex items-center gap-1.5">
                <PlatformDot platform={option} />
                {PLATFORM_LABELS[option]}
              </span>
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );

  return (
    <div className="flex shrink-0 flex-col gap-2">
      {showPlatform ? platformControl : null}

      <form className="flex items-center gap-1.5" onSubmit={handleSubmit}>
        <SearchField
          aria-label="Search or paste a link"
          className="min-w-0 flex-1"
          enterKeyHint="search"
          isSearching={isPending}
          maxLength={2048}
          onChange={handleQueryChange}
          placeholder="Search, or paste a link"
          value={query}
        />
        <Button
          className="shrink-0"
          disabled={isPending || !query.trim()}
          type="submit"
          variant="secondary"
        >
          Search
        </Button>
      </form>

      {/* Platform-specific filters */}
      {platform === "bandcamp" && (
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground text-xs">Type</span>
          <Select
            onValueChange={handleBandcampFilterChange}
            value={bandcampFilter === "" ? "all" : bandcampFilter}
          >
            <SelectTrigger
              aria-label="Result type"
              className="w-22.5"
              size="xs"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="t">Tracks</SelectItem>
              <SelectItem value="a">Albums</SelectItem>
              <SelectItem value="all">All</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}

      {platform === "youtube" && (
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground text-xs">Type</span>
          <Select
            onValueChange={handleYoutubeFilterChange}
            value={youtubeFilter}
          >
            <SelectTrigger
              aria-label="Result type"
              className="w-22.5"
              size="xs"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="songs">Songs</SelectItem>
              <SelectItem value="videos">Videos</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}
    </div>
  );
}
