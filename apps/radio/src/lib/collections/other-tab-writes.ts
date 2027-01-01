import { getBrowserStorage } from "@/lib/browser-storage";

export function subscribeToOtherTabStorageEvents(
  hears: (key: string | null) => boolean,
  listener: () => void
): () => void {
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
    queueMicrotask(listener);
  };
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}

export function subscribeToOtherTabStorageWrites(
  storageKey: string,
  listener: () => void
): () => void {
  return subscribeToOtherTabStorageEvents(
    (key) => key === storageKey,
    listener
  );
}
