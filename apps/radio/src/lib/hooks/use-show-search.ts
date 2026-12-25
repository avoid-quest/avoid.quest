import { useDebouncedValue } from "@tanstack/react-pacer";
import { useQuery } from "@tanstack/react-query";

import { searchShows } from "@/lib/platform-client";

/** Nine stations are asked each time, so not at every key. */
const TYPING_PAUSE_MS = 500;
const MIN_LENGTH = 3;

/** Past shows and episodes of stations that fit what is typed. */
export function useShowSearch(typed: string) {
  const query = typed.trim();
  const [asked] = useDebouncedValue(query, { wait: TYPING_PAUSE_MS });
  const isLongEnough = query.length >= MIN_LENGTH;
  const { data, isFetching } = useQuery({
    enabled: isLongEnough && asked === query,
    queryFn: ({ signal }) => searchShows(query, signal),
    queryKey: ["show-search", query],
    retry: false,
    staleTime: 1000 * 60 * 5,
  });
  return {
    isSearching: isLongEnough && (isFetching || asked !== query),
    results: isLongEnough ? (data ?? []) : [],
  };
}
