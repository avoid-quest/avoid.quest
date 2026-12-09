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
import { useLayoutEffect, useRef, useState } from "react";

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

const PLATFORM_HINTS: Record<SearchPlatform, string> = {
  all: "Tracks, shows and stations",
  bandcamp: "Tracks & albums from independent artists",
  local: "Curated and saved stations",
  mixcloud: "DJ mixes, radio shows & podcasts",
  "radio-browser": "Worldwide radio stations",
  radiogarden: "40,000+ radio stations worldwide",
  soundcloud: "Tracks, mixes & DJ sets",
  youtube: "Music videos & audio",
};

const PLATFORM_LABELS: Record<SearchPlatform, string> = {
  all: "All sources",
  bandcamp: "Bandcamp",
  local: "Station library",
  mixcloud: "Mixcloud",
  "radio-browser": "Radio Browser",
  radiogarden: "Radio Garden",
  soundcloud: "SoundCloud",
  youtube: "YouTube",
};

const PLATFORM_OPTIONS = [
  "bandcamp",
  "mixcloud",
  "radiogarden",
  "radio-browser",
  "local",
  "soundcloud",
  "youtube",
] as const satisfies SearchPlatform[];

const BANDCAMP_FILTER_LABELS: Record<"all" | "t" | "a", string> = {
  a: "Albums",
  all: "All",
  t: "Tracks",
};

const YOUTUBE_FILTER_LABELS: Record<"songs" | "videos", string> = {
  songs: "Songs",
  videos: "Videos",
};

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
  const requestGuard = useRef(createSearchRequestGuard()).current;

  useLayoutEffect(() => {
    requestGuard.setContext(searchContextKey);
    reset();
    return () => requestGuard.invalidate();
  }, [requestGuard, reset, searchContextKey]);

  const handleSubmit = (event: React.FormEvent) => {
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

  const platformItems: Record<SearchPlatform, React.ReactNode> = {
    all: PLATFORM_LABELS.all,
    bandcamp: (
      <span className="flex items-center gap-1.5">
        <PlatformDot platform="bandcamp" />
        {PLATFORM_LABELS.bandcamp}
      </span>
    ),
    local: (
      <span className="flex items-center gap-1.5">
        <PlatformDot platform="local" />
        {PLATFORM_LABELS.local}
      </span>
    ),
    mixcloud: (
      <span className="flex items-center gap-1.5">
        <PlatformDot platform="mixcloud" />
        {PLATFORM_LABELS.mixcloud}
      </span>
    ),
    "radio-browser": (
      <span className="flex items-center gap-1.5">
        <PlatformDot platform="radio-browser" />
        {PLATFORM_LABELS["radio-browser"]}
      </span>
    ),
    radiogarden: (
      <span className="flex items-center gap-1.5">
        <PlatformDot platform="radiogarden" />
        {PLATFORM_LABELS.radiogarden}
      </span>
    ),
    soundcloud: (
      <span className="flex items-center gap-1.5">
        <PlatformDot platform="soundcloud" />
        {PLATFORM_LABELS.soundcloud}
      </span>
    ),
    youtube: (
      <span className="flex items-center gap-1.5">
        <PlatformDot platform="youtube" />
        {PLATFORM_LABELS.youtube}
      </span>
    ),
  };

  const platformControl = locked ? (
    <div className="border-input dark:bg-input/30 flex h-8 w-[120px] shrink-0 items-center gap-1.5 rounded-md border px-3 text-xs">
      <PlatformDot platform={platform} />
      <span className="truncate">{PLATFORM_LABELS[platform]}</span>
    </div>
  ) : (
    <Select
      items={platformItems}
      onValueChange={handlePlatformChange}
      value={platform}
    >
      <SelectTrigger
        aria-label="Platform"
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
          className="h-8 shrink-0 px-2.5 text-xs"
          disabled={isPending || !query.trim()}
          size="sm"
          type="submit"
          variant="secondary"
        >
          Search
        </Button>
      </form>

      {/* Platform hint */}
      <p className="text-muted-foreground text-xs">
        {PLATFORM_HINTS[platform]}
      </p>

      {/* Platform-specific filters */}
      {platform === "bandcamp" && (
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground text-xs">Type</span>
          <Select
            items={BANDCAMP_FILTER_LABELS}
            onValueChange={handleBandcampFilterChange}
            value={bandcampFilter === "" ? "all" : bandcampFilter}
          >
            <SelectTrigger
              aria-label="Result type"
              className="h-6 w-[90px] px-2 text-xs data-[size=sm]:h-6"
              size="sm"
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
            items={YOUTUBE_FILTER_LABELS}
            onValueChange={handleYoutubeFilterChange}
            value={youtubeFilter}
          >
            <SelectTrigger
              aria-label="Result type"
              className="h-6 w-[90px] px-2 text-xs data-[size=sm]:h-6"
              size="sm"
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
