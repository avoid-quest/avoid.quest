// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers

import { Button, Spinner } from "@avoid.quest/ui";
import { ArrowLeftIcon, ListMusicIcon } from "lucide-react";
import { useEffect, useEffectEvent } from "react";

import type { Radio } from "@/lib/audio";
import { useHasEnteredViewport } from "@/lib/hooks/use-has-entered-viewport";
import { useSourceList } from "@/lib/hooks/use-source-list";
import { MAX_LIST_TRACKS } from "@/lib/platform-types";
import type { SourceSearchResult } from "@/lib/source-search-workflow";

import { StationRowSubtitle, StationRowText } from "../../station-row";
import { SearchResults } from "./search-results";

/** A list that somebody opened, and what was known of it by then. */
export type OpenedList = Pick<SourceSearchResult, "title" | "url">;

type SourceListProps = {
  isCurrentPick?: () => boolean;
  isLoadingAll?: boolean;
  list: OpenedList;
  mode?: "dj" | "node";
  onBack: () => void;
  onLoad: (radio: Radio) => void | Promise<void>;
  /** Takes the whole list; without it, only one of it can be taken. */
  onLoadAll?: (list: OpenedList) => void;
  onOpen: (list: SourceSearchResult) => void;
  onPick?: (result: SourceSearchResult) => void;
  onSettled?: () => void;
};

/** The end of the rows: the next page loads once somebody gets there. */
function MoreRows({
  hasFailed,
  isLoading,
  onMore,
}: {
  hasFailed: boolean;
  isLoading: boolean;
  onMore: () => void;
}) {
  const { elementRef, isVisible } = useHasEnteredViewport<HTMLDivElement>();
  const loadMore = useEffectEvent(onMore);
  const isWanted = isVisible && !isLoading && !hasFailed;
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- how far somebody scrolled: the next page loads at the end of the rows
  useEffect(() => {
    if (isWanted) {
      loadMore();
    }
  }, [isWanted]);
  return (
    <div className="flex h-10 items-center justify-center" ref={elementRef}>
      {hasFailed ? (
        <Button onClick={onMore} size="sm" variant="ghost">
          Load more
        </Button>
      ) : (
        <span className="text-muted-foreground">
          <Spinner className="size-3.5" />
        </span>
      )}
    </div>
  );
}

/** What is in a show, an album, a user or another list, to take one or all of it. */
export function SourceList({
  isCurrentPick,
  isLoadingAll = false,
  list,
  mode,
  onBack,
  onLoad,
  onLoadAll,
  onOpen,
  onPick,
  onSettled,
}: SourceListProps) {
  const {
    error,
    fetchNextPage,
    hasNextPage,
    isFetchNextPageError,
    isFetchingNextPage,
    isPending,
    items,
    title: foundTitle,
    total,
  } = useSourceList(list.url);
  const title = foundTitle ?? list.title;
  const count = total ?? (hasNextPage ? undefined : items.length);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex shrink-0 items-center gap-2">
        <Button
          aria-label="Back"
          onClick={onBack}
          size="icon-sm"
          variant="ghost"
        >
          <ArrowLeftIcon />
        </Button>
        <StationRowText title={title}>
          <StationRowSubtitle>
            {items.length > 0 && count ? String(count) : null}
          </StationRowSubtitle>
        </StationRowText>
        {onLoadAll && items.length > 0 ? (
          <Button
            className="shrink-0"
            disabled={isLoadingAll}
            onClick={() => onLoadAll({ title, url: list.url })}
            size="sm"
            variant="secondary"
          >
            {isLoadingAll ? <Spinner /> : <ListMusicIcon />}
            {total !== undefined && total > MAX_LIST_TRACKS
              ? `Load ${MAX_LIST_TRACKS}`
              : "Load all"}
          </Button>
        ) : null}
      </div>
      <SearchResults
        emptyLabel="There's nothing in it."
        error={items.length === 0 && error ? error.message : null}
        footer={
          hasNextPage ? (
            <MoreRows
              hasFailed={isFetchNextPageError}
              isLoading={isFetchingNextPage}
              onMore={() => {
                void fetchNextPage();
              }}
            />
          ) : null
        }
        isCurrentPick={isCurrentPick}
        isSearching={isPending}
        label={title}
        mode={mode}
        onLoad={onLoad}
        onOpen={onOpen}
        onPick={onPick}
        onSettled={onSettled}
        results={items}
        showEmpty={!isPending}
      />
    </div>
  );
}
