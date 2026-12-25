import { useInfiniteQuery } from "@tanstack/react-query";

import { openSourceList, readSourceList } from "@/lib/platform-client";
import type { OpenedList, SourceListPage } from "@/lib/platform-types";
import { detectPlayablePlatformFromUrl } from "@/lib/platform-url-policy";
import { getYouTubeClient } from "@/lib/youtube";

const isYouTube = (url: string) =>
  detectPlayablePlatformFromUrl(url) === "youtube";

async function open(url: string, signal: AbortSignal): Promise<OpenedList> {
  if (!isYouTube(url)) {
    return await openSourceList(url, signal);
  }
  // YouTube is asked from here, as for all of its links.
  const { title = "", ...page } = await getYouTubeClient().readPlaylist(
    url,
    undefined,
    signal
  );
  return { page, title, url };
}

const readOn = (
  url: string,
  cursor: string,
  signal: AbortSignal
): Promise<SourceListPage> =>
  isYouTube(url)
    ? getYouTubeClient().readPlaylist(url, cursor, signal)
    : readSourceList(url, cursor, signal);

type ReadPage = {
  page: SourceListPage;
  /** Its name, with the first page only. */
  title?: string;
};

/** What is in a list, which loads on with `fetchNextPage`. */
export function useSourceList(url: string) {
  const { data, ...query } = useInfiniteQuery({
    getNextPageParam: ({ page }: ReadPage) => page.nextCursor,
    initialPageParam: "",
    queryFn: async ({ pageParam, signal }): Promise<ReadPage> => {
      if (pageParam) {
        return { page: await readOn(url, pageParam, signal) };
      }
      return await open(url, signal);
    },
    queryKey: ["source-list", url],
    refetchOnMount: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    retry: 1,
    staleTime: 1000 * 60 * 5,
  });
  const seen = new Set<string>();
  const items = (data?.pages ?? []).flatMap(({ page }) =>
    // A list that grew meanwhile gives its last ones again.
    page.items.filter(({ id }) => !seen.has(id) && Boolean(seen.add(id)))
  );
  const [first] = data?.pages ?? [];
  return {
    ...query,
    items,
    title: first?.title,
    total: first?.page.total,
  };
}
