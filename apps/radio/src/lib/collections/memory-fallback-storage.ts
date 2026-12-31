import { captureError } from "@avoid.quest/error";
import type { StorageApi, StorageEventApi } from "@tanstack/react-db";

import { getBrowserStorage } from "@/lib/browser-storage";

import { createRowStorage } from "./stored-rows";
import type { RowFormat } from "./stored-rows";

type StorageListener = (event: StorageEvent) => void;

export type MemoryFallbackStorage = {
  /** For `localStorageCollectionOptions`; undefined without a window. */
  rows: StorageApi | undefined;
  storageEventApi: StorageEventApi | undefined;
  /** The same place, with its text as saved. */
  storage: StorageApi | undefined;
  /**
   * Run a startup write. If the browser refuses it, e.g. storage is full or
   * blocked, move the collection to memory for this visit and run it again,
   * rather than leave the app without the rows. A failed write rolls its
   * rows back, so `write` must insert them again.
   */
  persistOrKeepInMemory: (
    write: () => Promise<unknown>,
    label: string
  ) => Promise<void>;
};

/** localStorage for one collection, or memory when storage is unavailable. */
export function createMemoryFallbackStorage(
  getKey: (row: never) => string | number,
  format?: RowFormat
): MemoryFallbackStorage {
  // What was last read or saved, for when storage stops working during a visit.
  const memory = new Map<string, string>();
  // Resolved as TanStack DB does, so a page without a window keeps its default.
  const browserStorage =
    typeof window === "undefined"
      ? undefined
      : getBrowserStorage("localStorage", window);
  let keepInMemory = !browserStorage;

  const storage: StorageApi | undefined =
    typeof window === "undefined"
      ? undefined
      : {
          getItem: (key) => {
            if (!keepInMemory && browserStorage) {
              try {
                const text = browserStorage.getItem(key);
                if (text === null) {
                  memory.delete(key);
                } else {
                  memory.set(key, text);
                }
                return text;
              } catch {
                keepInMemory = true;
              }
            }
            return memory.get(key) ?? null;
          },
          removeItem: (key) => {
            if (!keepInMemory) {
              browserStorage?.removeItem(key);
            }
            memory.delete(key);
          },
          setItem: (key, value) => {
            if (!keepInMemory) {
              browserStorage?.setItem(key, value);
            }
            memory.set(key, value);
          },
        };

  const rows = storage && createRowStorage(storage, getKey, format);

  const forwarded = new WeakMap<StorageListener, StorageListener>();

  /**
   * Other tabs' writes, presented as events from `rows`: TanStack DB only
   * takes events from its own storage. A collection in memory ignores them.
   */
  const storageEventApi: StorageEventApi | undefined = storage && {
    addEventListener: (type, listener) => {
      const forward = (event: StorageEvent) => {
        if (keepInMemory || event.storageArea !== browserStorage) {
          return;
        }
        listener(
          new Proxy(event, {
            get: (target, property): unknown =>
              property === "storageArea" ? rows : Reflect.get(target, property),
          })
        );
      };
      forwarded.set(listener, forward);
      window.addEventListener(type, forward);
    },
    removeEventListener: (type, listener) => {
      const forward = forwarded.get(listener);
      if (forward) {
        forwarded.delete(listener);
        window.removeEventListener(type, forward);
      }
    },
  };

  return {
    persistOrKeepInMemory: async (write, label) => {
      try {
        await write();
      } catch (error) {
        if (keepInMemory || !storage) {
          throw error;
        }
        captureError(error, {
          operation: "keepRowsForThisVisit",
          surface: "ui",
          tags: { rows: label },
        });
        keepInMemory = true;
        await write();
      }
    },
    rows,
    storage,
    storageEventApi,
  };
}
