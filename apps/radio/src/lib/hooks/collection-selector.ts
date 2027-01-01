import { replaceEqualDeep } from "@tanstack/react-query";
import { useRef, useSyncExternalStore } from "react";

type SavedCollection<TKey, TRow> = {
  on: (event: "status:change", onChange: () => void) => () => void;
  readonly state: ReadonlyMap<TKey, TRow>;
  subscribeChanges: (
    onChange: () => void,
    options: { includeInitialState: false }
  ) => { unsubscribe: () => void };
};

export function createCollectionSelector<TKey, TRow>(
  collection: SavedCollection<TKey, TRow>
) {
  const noRows: ReadonlyMap<TKey, TRow> = new Map();
  const subscribe = (onChange: () => void) => {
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
      const value = replaceEqualDeep(last.current?.value, select(rows));
      last.current = { value };
      return value;
    };
    return useSyncExternalStore(
      subscribe,
      () => read(here, collection.state),
      () => read(server, noRows)
    );
  };
}
