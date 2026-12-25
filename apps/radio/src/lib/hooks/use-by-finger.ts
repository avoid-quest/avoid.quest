import { useSyncExternalStore } from "react";

const query = () => globalThis.window?.matchMedia?.("(pointer: coarse)");

function subscribe(tell: () => void) {
  const media = query();
  media?.addEventListener("change", tell);
  return () => media?.removeEventListener("change", tell);
}

/** Whether the screen is mostly touched: a phone, also on its side, or a tablet. */
export const useByFinger = (): boolean =>
  useSyncExternalStore(
    subscribe,
    () => query()?.matches ?? false,
    () => false
  );
