/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers */
import { Button, cn, ScrollArea } from "@avoid.quest/ui";
import { BookmarkPlusIcon, CheckIcon, LinkIcon, PlayIcon } from "lucide-react";
import {
  lazy,
  Suspense,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { ReactNode, RefObject } from "react";

import type { Radio } from "@/lib/audio";
import { useShowSearch } from "@/lib/hooks/use-show-search";
import { useUnifiedRadioSearch } from "@/lib/hooks/use-unified-radio-search";
import type { UnifiedRadioSearchResult } from "@/lib/hooks/use-unified-radio-search";
import {
  detectPlayablePlatformFromUrl,
  isListLink,
  pastedLink,
} from "@/lib/platform-url-policy";

import type { OpenedList } from "./dj/external-search/source-list";
import { EmptyHint } from "./empty-hint";
import { InlineError } from "./inline-error";
import { RadioLogo } from "./radio-logo";
import { SearchField } from "./search-field";
import {
  formatLocation,
  StationRowSubtitle,
  StationRowText,
  stationRowButtonClassName,
  stationRowClassName,
} from "./station-row";

type RadioSearchBarProps = {
  radios: Radio[];
  onSelectDiscovered: (radio: Radio) => void;
  onSelectLocal: (radio: Radio) => void;
  onSaveDiscovered?: (radio: Radio) => void;
  /**
   * A pasted http(s) link, offered as its own row instead of a search.
   * Resolves to why it didn't load, or null once it did. `signal` aborts
   * when the query changes or a result is picked before it resolves, so the
   * loader must not commit afterwards.
   */
  onSubmitUrl?: (url: string, signal: AbortSignal) => Promise<string | null>;
  /** Also finds past shows of stations, and plays them as a station. */
  playsShows?: boolean;
  className?: string;
  /** The results list; e.g. wider than a narrow field. */
  dropdownClassName?: string;
  placeholder?: string;
  /** What was typed before this field was there, and whether to go on typing. */
  initialQuery?: string;
  isInitiallyFocused?: boolean;
};

/** With the code that loads songs, which a station needs none of. */
const ShowRows = lazy(() => import("./single/show-rows"));

/** Whether a link is to a show, which opens, and not to one episode. */
const isShowList = (url: string): boolean =>
  isListLink(url) && detectPlayablePlatformFromUrl(url) === "radio-shows";

/** The pasted link's row: Enter or a click loads it. */
function LinkRow({
  id,

  url,
  isLoading,
  onSelect,
}: {
  id: string;
  url: string;
  isLoading: boolean;
  onSelect: () => void;
}) {
  return (
    <tr
      aria-selected
      className={cn(stationRowClassName, "bg-muted/40")}
      id={id}
      tabIndex={-1}
    >
      {/* oxlint-disable-next-line jsx-a11y/control-has-associated-label -- StationRowText writes its name. */}
      <td className="flex min-w-0 flex-1">
        <button
          className={stationRowButtonClassName}
          disabled={isLoading}
          onClick={onSelect}
          type="button"
        >
          <span className="bg-muted text-muted-foreground flex size-8 shrink-0 items-center justify-center rounded-sm">
            <LinkIcon className="size-3.5" />
          </span>
          <StationRowText
            title={isLoading ? "Loading link…" : "Play this link"}
          >
            <StationRowSubtitle>{url}</StationRowSubtitle>
          </StationRowText>
        </button>
      </td>
    </tr>
  );
}

function resultDetails(result: UnifiedRadioSearchResult): string | undefined {
  return formatLocation(result.location, result.country) || result.description;
}

function sourceLabel(result: UnifiedRadioSearchResult): string {
  if (result.action.type === "local") {
    return "Your collection";
  }
  if (result.sources.length > 1) {
    return `${result.sources.length} station directories`;
  }
  return result.action.type === "radio-browser"
    ? "Radio Browser"
    : "Radio Garden";
}

function assertNever(value: never): never {
  throw new Error(`Unsupported search result: ${String(value)}`);
}

function SearchResultRow({
  id,
  result,
  isActive,
  onSelect,
  onSave,
  canSave,
}: {
  id: string;
  result: UnifiedRadioSearchResult;
  isActive: boolean;
  onSelect: (result: UnifiedRadioSearchResult) => void;
  onSave: (result: UnifiedRadioSearchResult) => void;
  canSave: boolean;
}) {
  const details = resultDetails(result);
  const isLocal = result.action.type === "local";
  const handleSelect = () => onSelect(result);
  const handleSave = () => onSave(result);
  let action: React.ReactNode = null;
  if (isLocal) {
    action = (
      <span
        aria-label="In your collection"
        className="text-muted-foreground flex size-7 shrink-0 items-center justify-center"
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- An inline drawing, in the colour of the text.
        role="img"
      >
        <CheckIcon className="size-3.5" />
      </span>
    );
  } else if (canSave) {
    action = (
      <Button
        aria-label={`Save ${result.name} to collection`}
        className="shrink-0"
        onClick={handleSave}
        size="icon-sm"
        variant="ghost"
      >
        <BookmarkPlusIcon className="size-3.5" />
      </Button>
    );
  }

  return (
    <tr
      aria-selected={isActive}
      className={cn(stationRowClassName, isActive && "bg-muted/40")}
      id={id}
      tabIndex={-1}
      title={sourceLabel(result)}
    >
      <td className="flex min-w-0 flex-1">
        <button
          aria-label={`Listen to ${result.name}`}
          className={stationRowButtonClassName}
          onClick={handleSelect}
          type="button"
        >
          <RadioLogo
            decorative
            logoUrl={result.logoUrl}
            name={result.name}
            size="md"
          />
          <StationRowText title={result.name}>
            <StationRowSubtitle>{details}</StationRowSubtitle>
          </StationRowText>
          <PlayIcon className="text-muted-foreground/0 group-hover:text-muted-foreground/50 size-3.5 shrink-0 transition-colors" />
        </button>
      </td>
      {action ? <td>{action}</td> : null}
    </tr>
  );
}

/**
 * A pasted http(s) link in the search: loads through `onSubmitUrl` instead
 * of searching, and keeps why it failed next to it.
 */
function usePastedLink(
  query: string,
  onSubmitUrl: RadioSearchBarProps["onSubmitUrl"],
  onLoaded: () => void
) {
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  // The submission in flight; a later query or pick aborts it.
  const pending = useRef<AbortController | null>(null);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the link that loads: a deleted Station's must not fill a new one that takes its id
  useEffect(() => () => pending.current?.abort(), []);
  const url = onSubmitUrl ? pastedLink(query) : null;
  const submit = () => {
    if (!(url && onSubmitUrl) || isLoading) {
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    const { signal } = controller;
    setError(null);
    setIsLoading(true);
    onSubmitUrl(url, signal)
      .then((failure) => {
        if (signal.aborted) {
          return;
        }
        if (failure) {
          setError(failure);
        } else {
          onLoaded();
        }
      })
      .catch((cause: unknown) => {
        if (!signal.aborted) {
          setError(cause instanceof Error ? cause.message : String(cause));
        }
      })
      .finally(() => {
        if (pending.current === controller) {
          pending.current = null;
          setIsLoading(false);
        }
      });
  };
  /** A newer query or pick wins over the link still loading. */
  const cancel = () => {
    pending.current?.abort();
    pending.current = null;
    setIsLoading(false);
    setError(null);
  };
  return { cancel, error, isLoading, submit, url };
}

type PastedLink = ReturnType<typeof usePastedLink>;

/** The pasted link's option, and why it failed if it did. */
function PastedLinkList({
  link,
  listId,
  optionId,
}: {
  link: PastedLink & { url: string };
  listId: string;
  optionId: string;
}) {
  return (
    <>
      <table
        aria-label="Station results"
        className="flex w-0 min-w-full flex-col p-1"
        id={listId}
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-to-interactive-role -- Grid popups can use native table semantics.
        role="grid"
      >
        <tbody className="flex flex-col">
          <LinkRow
            id={optionId}
            isLoading={link.isLoading}
            onSelect={link.submit}
            url={link.url}
          />
        </tbody>
      </table>
      {link.error ? (
        <InlineError className="mx-2 mb-2">{link.error}</InlineError>
      ) : null}
    </>
  );
}

/** What the screen reader hears about the open results. */
function searchStatus(
  showDropdown: boolean,
  link: PastedLink,
  resultCount: number,
  emptyLabel: string
): string {
  if (!showDropdown) {
    return "";
  }
  if (link.url) {
    return link.error ?? "Enter plays this link";
  }
  if (resultCount === 0) {
    return emptyLabel;
  }
  return `${resultCount} ${resultCount === 1 ? "station" : "stations"}`;
}

function isComposing(event: KeyboardEvent) {
  // oxlint-disable-next-line typescript/no-deprecated -- Safari ends a word before the Enter that picks it, so only this number tells it from an Enter that searches.
  return event.isComposing || event.keyCode === 229;
}

function searchEmptyLabel(isSearching: boolean, failed: boolean) {
  if (isSearching) {
    return "Searching…";
  }
  return failed
    ? "Couldn’t reach the station directory. Try again."
    : "No stations found";
}

function DirectoryFailure({
  visible,
  hasResults,
  retry,
}: {
  visible: boolean;
  hasResults: boolean;
  retry: () => void;
}) {
  if (!visible) {
    return null;
  }
  return (
    <div className="text-muted-foreground flex items-center justify-between gap-2 px-3 py-2 text-xs">
      {hasResults ? <span>Couldn’t reach the station directory.</span> : null}
      <Button onClick={retry} size="sm" variant="ghost">
        Retry station search
      </Button>
    </div>
  );
}

type SearchResultsProps = {
  results: UnifiedRadioSearchResult[];
  listId: string;
  resultIdPrefix: string;
  activeIndex: number;
  canSave: boolean;
  onSave: (result: UnifiedRadioSearchResult) => void;
  onSelect: (result: UnifiedRadioSearchResult) => void;
};

function SearchResults({
  results,
  listId,
  resultIdPrefix,
  activeIndex,
  canSave,
  onSave,
  onSelect,
}: SearchResultsProps) {
  if (results.length === 0) {
    return null;
  }
  return (
    <table
      aria-label="Station results"
      className="flex w-0 min-w-full flex-col p-1"
      id={listId}
      // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-to-interactive-role -- Grid popups can use native table semantics.
      role="grid"
    >
      <tbody className="flex flex-col">
        {results.map((result, index) => (
          <SearchResultRow
            canSave={canSave}
            id={`${resultIdPrefix}-${index}`}
            isActive={index === activeIndex}
            key={result.key}
            onSave={onSave}
            onSelect={onSelect}
            result={result}
          />
        ))}
      </tbody>
    </table>
  );
}

/** The result that Enter plays. Arrow keys move it. */
function useActiveResult(results: readonly UnifiedRadioSearchResult[]) {
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [first] = results;
  const chosen = results.find(({ key }) => key === activeKey);
  // The first one for this text stays the active one when others arrive before it.
  if (!chosen && first && !first.isLeftOver) {
    setActiveKey(first.key);
  }
  const active = chosen ?? first;
  return { activeIndex: active ? results.indexOf(active) : 0, setActiveKey };
}

/** All that is under the field: a list that was opened, or what was found, and what failed. */
function SearchDropdown({
  className,
  children: openedList,
  directory: { failedSources, isSearching, retry },
  emptyLabel,
  link,
  listId,
  resultIdPrefix,
  shows,
  showsRef,
  ...found
}: SearchResultsProps & {
  children: ReactNode;
  className: string | undefined;
  directory: Pick<
    ReturnType<typeof useUnifiedRadioSearch>,
    "failedSources" | "isSearching" | "retry"
  >;
  emptyLabel: string;
  link: PastedLink;
  /** The past shows, which come after the stations. */
  shows: ReactNode;
  showsRef: RefObject<HTMLDivElement | null>;
}) {
  const { url } = link;
  const hasResults = found.results.length > 0;
  return (
    <div
      className={cn(
        "bg-popover text-popover-foreground ring-foreground/10 absolute right-0 left-0 z-50 mt-1 overflow-hidden rounded-lg shadow-md ring-1",
        className
      )}
    >
      {openedList ? (
        <div className="flex h-72 flex-col p-2">{openedList}</div>
      ) : (
        <ScrollArea className="max-h-72">
          {url ? (
            <PastedLinkList
              link={{ ...link, url }}
              listId={listId}
              optionId={`${resultIdPrefix}-0`}
            />
          ) : (
            <SearchResults
              {...found}
              listId={listId}
              resultIdPrefix={resultIdPrefix}
            />
          )}
          {shows ? (
            <div className="p-1" ref={showsRef}>
              {shows}
            </div>
          ) : null}
          {url || hasResults || shows ? null : (
            <EmptyHint>{emptyLabel}</EmptyHint>
          )}
        </ScrollArea>
      )}
      <DirectoryFailure
        hasResults={hasResults}
        retry={retry}
        visible={!url && Boolean(failedSources?.length) && !isSearching}
      />
    </div>
  );
}

export function RadioSearchBar({
  radios,
  onSelectDiscovered,
  onSelectLocal,
  onSaveDiscovered,
  onSubmitUrl,
  className,
  dropdownClassName,
  playsShows = false,
  placeholder = "Search stations…",
  initialQuery = "",
  isInitiallyFocused = false,
}: RadioSearchBarProps) {
  const [query, setQuery] = useState(initialQuery);
  const [isOpen, setIsOpen] = useState(false);
  const resultIdPrefix = useId();
  const listId = `${resultIdPrefix}-list`;
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const pointerType = useRef("mouse");
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the keyboard, which goes on where the first screen had it
  useLayoutEffect(() => {
    if (isInitiallyFocused) {
      const end = initialQuery.length;
      inputRef.current?.focus({ preventScroll: true });
      inputRef.current?.setSelectionRange(end, end);
    }
  }, [initialQuery, isInitiallyFocused]);
  // Focus stays in the input, so typing again reopens the results.
  const resetSearch = () => {
    setIsOpen(false);
    setQuery("");
    setOpenedList(null);
    if (pointerType.current !== "touch") {
      inputRef.current?.focus({ preventScroll: true });
    }
  };
  const [openedList, setOpenedList] = useState<OpenedList | null>(null);
  const link = usePastedLink(query, onSubmitUrl, resetSearch);
  const pastedUrl = link.url;
  const submitLink = () => {
    if (playsShows && pastedUrl && isShowList(pastedUrl)) {
      link.cancel();
      setOpenedList({ title: pastedUrl, url: pastedUrl });
    } else {
      link.submit();
    }
  };
  const showRows = useRef<HTMLDivElement>(null);
  const isSearchable = isOpen && !pastedUrl;
  const shows = useShowSearch(playsShows && isSearchable ? query : "");
  const { isSearching, results, failedSources, retry } = useUnifiedRadioSearch(
    pastedUrl ? "" : query,
    radios,
    isSearchable
  );
  const { activeIndex, setActiveKey } = useActiveResult(results);

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- clicks anywhere else on the page, which close the results
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      const { target } = event;
      if (!(target instanceof Node && containerRef.current?.contains(target))) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const selectResult = (result: UnifiedRadioSearchResult) => {
    link.cancel();
    switch (result.action.type) {
      case "local": {
        onSelectLocal(result.action.radio);
        break;
      }
      case "radio-browser": {
        onSelectDiscovered(result.action.radio);
        break;
      }
      case "radio-garden": {
        onSelectDiscovered(result.action.radio);
        break;
      }
      default: {
        assertNever(result.action);
      }
    }
    resetSearch();
  };

  const saveResult = (result: UnifiedRadioSearchResult) => {
    if (result.action.type !== "local") {
      onSaveDiscovered?.(result.action.radio);
    }
  };
  const handleQueryChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    link.cancel();
    setQuery(event.target.value);
    setOpenedList(null);
    setActiveKey(null);
    setIsOpen(true);
  };
  const hasQuery = query.trim().length > 0;
  const showDropdown = isOpen && hasQuery;
  const lastIndex = results.length - 1;
  const moveActive = (step: number) => {
    const next = Math.max(0, Math.min(activeIndex + step, lastIndex));
    setActiveKey(results[next]?.key ?? null);
    document
      .getElementById(`${resultIdPrefix}-${next}`)
      ?.scrollIntoView({ block: "nearest" });
  };
  const handleFocus = () => setIsOpen(true);
  // Mouse clicks outside are handled above; this covers keyboard focus
  // leaving (a null relatedTarget is a click, not a focus move).
  const handleBlur = (event: React.FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget;
    if (next instanceof Node && !event.currentTarget.contains(next)) {
      setIsOpen(false);
    }
  };
  /** Enter: the pasted link, or the active result. False when neither. */
  const pickActive = () => {
    if (openedList) {
      return true;
    }
    if (pastedUrl) {
      submitLink();
      return true;
    }
    const active = results[activeIndex];
    if (active) {
      selectResult(active);
      return true;
    }
    const show = showRows.current?.querySelector("button");
    show?.click();
    return Boolean(show);
  };
  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (isComposing(event.nativeEvent)) {
      return;
    }
    pointerType.current = "keyboard";
    if (event.key === "Escape") {
      if (query || showDropdown) {
        event.preventDefault();
        link.cancel();
        resetSearch();
      }
      return;
    }
    // Without visible results, arrows and Enter keep their usual meaning.
    if (!showDropdown) {
      return;
    }
    if (!pastedUrl && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      if (event.key === "ArrowDown" && activeIndex >= lastIndex) {
        // The past shows come after the stations.
        showRows.current?.querySelector("button")?.focus();
        return;
      }
      moveActive(event.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if (event.key === "Enter" && pickActive()) {
      event.preventDefault();
    }
  };

  const showRowsOf = (list: OpenedList | null) => (
    <Suspense fallback={null}>
      <ShowRows
        list={list}
        onList={setOpenedList}
        onPlay={(radio) => {
          onSelectDiscovered(radio);
          resetSearch();
        }}
        results={shows.results}
      />
    </Suspense>
  );

  const isBusy = isSearching || shows.isSearching;
  const emptyLabel = searchEmptyLabel(isBusy, Boolean(failedSources?.length));
  const statusLabel = searchStatus(
    showDropdown,
    link,
    results.length,
    emptyLabel
  );
  const hasResultsPopup =
    showDropdown && (pastedUrl !== null || results.length > 0);
  const activeResultId = hasResultsPopup
    ? `${resultIdPrefix}-${activeIndex}`
    : undefined;

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: focus bookkeeping that closes the results when focus leaves the search
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: focus bookkeeping that closes the results when focus leaves the search
    <div
      className={cn("relative", className)}
      onBlur={handleBlur}
      onPointerDownCapture={(event) => {
        pointerType.current = event.pointerType;
      }}
      ref={containerRef}
    >
      <SearchField
        aria-activedescendant={activeResultId}
        aria-autocomplete="list"
        aria-controls={hasResultsPopup ? listId : undefined}
        aria-expanded={showDropdown}
        aria-haspopup="grid"
        aria-label="Search stations"
        isSearching={isBusy}
        // Pasted links can be long (signed HLS, share links); text stays short.
        maxLength={onSubmitUrl ? 2048 : 200}
        onChange={handleQueryChange}
        onFocus={handleFocus}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        ref={inputRef}
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- It is an input, and says that a grid of results belongs to it.
        role="combobox"
        value={query}
      />
      <output className="sr-only">{statusLabel}</output>

      {showDropdown ? (
        <SearchDropdown
          activeIndex={activeIndex}
          canSave={Boolean(onSaveDiscovered)}
          className={dropdownClassName}
          directory={{ failedSources, isSearching, retry }}
          emptyLabel={emptyLabel}
          link={{ ...link, submit: submitLink }}
          listId={listId}
          onSave={saveResult}
          onSelect={selectResult}
          resultIdPrefix={resultIdPrefix}
          results={results}
          shows={shows.results.length > 0 ? showRowsOf(null) : null}
          showsRef={showRows}
        >
          {openedList ? showRowsOf(openedList) : null}
        </SearchDropdown>
      ) : null}
    </div>
  );
}
