import { compareDeep } from "@tanstack/react-store";
import { useRef, useSyncExternalStore } from "react";

type SavedCollection<TKey, TRow> = {
  on: (event: "status:change", onChange: () => void) => () => void;
  readonly state: ReadonlyMap<TKey, TRow>;
  subscribeChanges: (
    onChange: () => void,
    options: { includeInitialState: false }
  ) => { unsubscribe: () => void };
};

/**
 * A hook that reads from a saved collection and draws again only when what it
 * selects is another: storage makes every row anew, untouched ones too. The
 * server draws what no rows give.
 */
export function createCollectionSelector<TKey, TRow>(
  collection: SavedCollection<TKey, TRow>
) {
  const noRows: ReadonlyMap<TKey, TRow> = new Map();
  const subscribe = (onChange: () => void) => {
    // `false` stands for "I have them all": without it, nobody tells that one is taken out.
    const changes = collection.subscribeChanges(onChange, {
      includeInitialState: false,
    });
    const stopStatus = collection.on("status:change", onChange);
    return () => {
      changes.unsubscribe();
      stopStatus();
    };
  };

  return function useCollection<T>(
    select: (rows: ReadonlyMap<TKey, TRow>) => T
  ): T {
    const here = useRef<{ value: T } | null>(null);
    const server = useRef<{ value: T } | null>(null);
    const read = (last: typeof here, rows: ReadonlyMap<TKey, TRow>) => {
      const value = select(rows);
      if (!(last.current && compareDeep(last.current.value, value))) {
        last.current = { value };
      }
      return last.current.value;
    };
    return useSyncExternalStore(
      subscribe,
      () => read(here, collection.state),
      () => read(server, noRows)
    );
  };
}
