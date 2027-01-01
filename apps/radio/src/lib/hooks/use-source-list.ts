import { useInfiniteQuery } from "@tanstack/react-query";

import type { SourceListPage } from "@/lib/platform-types";
import { openList, readListPage } from "@/lib/whole-list";

type ReadPage = {
  page: SourceListPage;
  title?: string;
};

export function useSourceList(url: string) {
  const { data, ...query } = useInfiniteQuery({
    getNextPageParam: ({ page }: ReadPage) => page.nextCursor,
    initialPageParam: "",
    queryFn: async ({ pageParam, signal }): Promise<ReadPage> => {
      if (pageParam) {
        return { page: await readListPage(url, pageParam, signal) };
      }
      return await openList(url, signal);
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
