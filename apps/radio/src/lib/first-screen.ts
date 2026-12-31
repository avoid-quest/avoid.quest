import { useSyncExternalStore } from "react";

/**
 * The first screen is the server's markup (components/radio/first-screen.tsx).
 * It stays up until the app under it has something to show, then goes for good.
 */
let holds = 0;
let isGone = false;
const listeners = new Set<() => void>();

/** A page opens with it. Only tests open more than one. */
export function raiseFirstScreen(): void {
  holds = 0;
  isGone = false;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Keeps the first screen up until the returned release is called. */
export function holdFirstScreen(): () => void {
  holds += 1;
  return () => {
    holds -= 1;
    // One loading screen may replace another in the same commit.
    queueMicrotask(() => {
      if (holds === 0 && !isGone) {
        isGone = true;
        for (const listener of listeners) {
          listener();
        }
      }
    });
  };
}

export function useIsFirstScreenUp(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => !isGone,
    () => true
  );
}

/** What the listener did on the first screen, for the app that replaces it. */
export function readFirstScreen() {
  const screen = document.querySelector("[data-first-screen]");
  const search = screen?.querySelector("input");
  const { activeElement } = document;
  return {
    /** The station whose row has the focus, named as `pressed` is. */
    focused:
      (screen?.contains(activeElement) &&
        activeElement?.closest<HTMLElement>("[data-station]")?.dataset
          .station) ||
      null,
    isSearching: Boolean(search) && search === activeElement,
    /** A saved station's id, or a default station's name on a first visit. */
    pressed:
      screen?.querySelector<HTMLElement>("[aria-current]")?.dataset.station ??
      null,
    query: search?.value ?? "",
    scrollTop: screen?.querySelector("[data-stations]")?.scrollTop ?? 0,
  };
}
