import { getBrowserStorage } from "@/lib/browser-storage";

/**
 * Calls `listener` after a storage event for a localStorage key `hears`;
 * the key is null when another tab cleared localStorage. A tab's own
 * writes never call it, rolled-back ones included: the browser sends
 * storage events only to the other tabs.
 */
export function subscribeToOtherTabStorageEvents(
  hears: (key: string | null) => boolean,
  listener: () => void
): () => void {
  // Without browser storage, no other tab's write can reach this one.
  const storage =
    typeof window === "undefined"
      ? undefined
      : getBrowserStorage("localStorage", window);
  if (!storage) {
    return () => undefined;
  }
  const onStorage = (event: StorageEvent) => {
    if (event.storageArea !== storage || !hears(event.key)) {
      return;
    }
    // The collection's own storage listener syncs the write first.
    queueMicrotask(listener);
  };
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}

/**
 * Calls `listener` after another tab writes the local-storage collection
 * stored under `storageKey`, once this tab's collection holds the write.
 * Another tab clearing localStorage writes nothing, and the collection's
 * sync ignores it, so it does not call it either.
 */
export function subscribeToOtherTabStorageWrites(
  storageKey: string,
  listener: () => void
): () => void {
  return subscribeToOtherTabStorageEvents(
    (key) => key === storageKey,
    listener
  );
}
