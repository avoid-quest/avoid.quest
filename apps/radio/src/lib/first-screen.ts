import { useSyncExternalStore } from "react";

let holds = 0;
let isGone = false;
const listeners = new Set<() => void>();

export function raiseFirstScreen(): void {
  holds = 0;
  isGone = false;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function holdFirstScreen(): () => void {
  holds += 1;
  return () => {
    holds -= 1;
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

export function readFirstScreen() {
  const screen = document.querySelector("[data-first-screen]");
  const search = screen?.querySelector("input");
  const { activeElement } = document;
  return {
    focused:
      (screen?.contains(activeElement) &&
        activeElement?.closest<HTMLElement>("[data-station]")?.dataset
          .station) ||
      null,
    isSearching: Boolean(search) && search === activeElement,
    pressed:
      screen?.querySelector<HTMLElement>("[aria-current]")?.dataset.station ??
      null,
    query: search?.value ?? "",
    scrollTop: screen?.querySelector("[data-stations]")?.scrollTop ?? 0,
  };
}
