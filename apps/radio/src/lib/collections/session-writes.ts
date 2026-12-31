import { Throttler } from "@tanstack/react-pacer";

export const PACE = { leading: true, trailing: true, wait: 250 };

const leaveListeners = new Set<() => void>();
export const writers = new Set<{ flush: () => unknown }>();
let listeningWindow: Window | undefined;

export function flushPlaybackSessionWrites(): void {
  for (const writer of writers) {
    writer.flush();
  }
}

function leavePage(): void {
  for (const listener of leaveListeners) {
    listener();
  }
  flushPlaybackSessionWrites();
}

export function installFlushListeners(): void {
  if (typeof window === "undefined" || listeningWindow === window) {
    return;
  }
  listeningWindow = window;
  window.addEventListener("pagehide", leavePage);
  window.document.addEventListener("visibilitychange", () => {
    if (window.document.visibilityState === "hidden") {
      leavePage();
    }
  });
  // Wheel and MIDI have no release signal and use the trailing write.
  window.addEventListener("pointerup", flushPlaybackSessionWrites);
  window.addEventListener("pointercancel", flushPlaybackSessionWrites);
  window.addEventListener("keyup", flushPlaybackSessionWrites);
}

/** Calls `listener` when the page is hidden or closed, in time to save, until you call what it gives. */
export function onPageLeave(listener: () => void): () => void {
  leaveListeners.add(listener);
  installFlushListeners();
  return () => leaveListeners.delete(listener);
}

/**
 * For a screen that doesn't wait for the saved session to show an edit: `write` runs at most every
 * 250 ms, and on release. Each edit of the session copies and checks all of it, too much for every
 * step of a knob.
 */
export function createPacedWrite(write: () => void) {
  const throttler = new Throttler(write, PACE);
  const writer = { flush: () => throttler.flush() };
  return {
    ask: (): void => {
      writers.add(writer);
      installFlushListeners();
      throttler.maybeExecute();
    },
    flush: writer.flush,
  };
}
