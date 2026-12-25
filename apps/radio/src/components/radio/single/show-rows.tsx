// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers

import type { Radio } from "@/lib/audio";
import type { UnifiedSearchResult } from "@/lib/platform-types";

import { SearchResults } from "../dj/external-search/search-results";
import { SourceList } from "../dj/external-search/source-list";
import type { OpenedList } from "../dj/external-search/source-list";

/** Past shows below the stations that Single found, or what is in one of them. */
export default function ShowRows({
  list,
  onList,
  onPlay,
  results,
}: {
  list: OpenedList | null;
  onList: (list: OpenedList | null) => void;
  onPlay: (radio: Radio) => void;
  results: UnifiedSearchResult[];
}) {
  return list ? (
    <SourceList
      key={list.url}
      list={list}
      onBack={() => onList(null)}
      onLoad={onPlay}
      onOpen={onList}
    />
  ) : (
    <SearchResults
      error={null}
      label="Past shows"
      onLoad={onPlay}
      onOpen={onList}
      results={results}
    />
  );
}
