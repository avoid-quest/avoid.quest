import type { StorageApi, StorageEventApi } from "@tanstack/react-db";

import { getBrowserStorage } from "@/lib/browser-storage";
import { reportFirstFailureOf } from "@/lib/report-failure";

import { createRowStorage } from "./stored-rows";
import type { RowFormat } from "./stored-rows";

type StorageListener = (event: StorageEvent) => void;

export type MemoryFallbackStorage = {
  rows: StorageApi | undefined;
  storageEventApi: StorageEventApi | undefined;
  storage: StorageApi | undefined;
  persistOrKeepInMemory: (
    write: () => Promise<unknown>,
    label: string
  ) => Promise<void>;
};

export function createMemoryFallbackStorage(
  getKey: (row: never) => string | number,
  format?: RowFormat
): MemoryFallbackStorage {
  const memory = new Map<string, string>();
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
        reportFirstFailureOf("keepRowsForThisVisit", { rows: label })(error);
        keepInMemory = true;
        await write();
      }
    },
    rows,
    storage,
    storageEventApi,
  };
}
