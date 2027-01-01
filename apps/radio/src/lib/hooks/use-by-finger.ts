import { useSyncExternalStore } from "react";

const query = () => globalThis.window?.matchMedia?.("(pointer: coarse)");

function subscribe(tell: () => void) {
  const media = query();
  media?.addEventListener("change", tell);
  return () => media?.removeEventListener("change", tell);
}

export const useByFinger = (): boolean =>
  useSyncExternalStore(
    subscribe,
    () => query()?.matches ?? false,
    () => false
  );
