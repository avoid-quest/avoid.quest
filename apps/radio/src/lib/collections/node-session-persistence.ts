import { captureError } from "@avoid.quest/error";
import { createPacedMutations } from "@tanstack/react-db";
import type { Transaction } from "@tanstack/react-db";
import { Throttler } from "@tanstack/react-pacer";
import { toast } from "sonner";

import { whyNotSaved } from "@/lib/browser-storage";

import {
  playbackSessionsCollection,
  updatePlaybackSession,
} from "./playback-sessions";
import type { PlaybackSessionId } from "./playback-sessions";

const PACE = { leading: true, trailing: true, wait: 250 };

/** Keep live edits optimistic; write at most every 250 ms and flush on release. */
export function createPlaybackSessionPersistence(
  sessionId: PlaybackSessionId,
  onError: (error: unknown) => void = (error) => {
    captureError(error, { operation: "persistPlaybackSession", surface: "ui" });
  }
) {
  const throttler = new Throttler((commit: () => unknown) => commit(), PACE);
  type Edit = {
    updater: Parameters<typeof updatePlaybackSession>[1];
    apply?: () => void;
  };
  const recoveries = new Map<Transaction, Set<() => void>>();
  const mutate = createPacedMutations<Edit>({
    mutationFn: ({ transaction }) =>
      playbackSessionsCollection.utils.acceptMutations(transaction),
    onMutate: ({ updater, apply }) => {
      updatePlaybackSession(sessionId, updater, true);
      // Audio sees the optimistic value before even the leading storage write.
      apply?.();
    },
    strategy: {
      _type: "throttle",
      cleanup: () => throttler.cancel(),
      execute: (commit) => throttler.maybeExecute(commit),
      options: PACE,
    },
  });
  let pending: Transaction | undefined;
  const writer = {
    flush: () => throttler.flush(),
    update(
      updater: Parameters<typeof updatePlaybackSession>[1],
      apply?: () => void
    ) {
      writers.add(writer);
      const transaction = mutate({ apply, updater });
      const callbacks = recoveries.get(transaction) ?? new Set<() => void>();
      recoveries.set(transaction, callbacks);
      if (apply) {
        callbacks.add(apply);
      }
      if (pending !== transaction) {
        pending = transaction;
        transaction.when("settled").then(
          () => {
            recoveries.delete(transaction);
            if (pending === transaction) {
              writers.delete(writer);
            }
          },
          (error: unknown) => {
            // The transaction has rolled back before this promise rejects.
            for (const recover of recoveries.get(transaction) ?? []) {
              recover();
            }
            recoveries.delete(transaction);
            if (pending === transaction) {
              writers.delete(writer);
            }
            onError(error);
            toast.error(
              whyNotSaved(error, "Your mix settings could not be saved.")
            );
          }
        );
      }
    },
    /** Waits for writes made while waiting too, e.g. a commit's. */
    async whenSettled() {
      let settled: Transaction | undefined;
      while (settled !== pending) {
        settled = pending;
        throttler.flush();
        // oxlint-disable-next-line no-await-in-loop -- Another write can follow while this one is saved.
        await settled?.when("settled");
      }
    },
  };
  installFlushListeners();
  return writer;
}

type SessionWriter = ReturnType<typeof createPlaybackSessionPersistence>;
const leaveListeners = new Set<() => void>();
const writers = new Set<{ flush: () => unknown }>();
const sessionWriters = new Map<PlaybackSessionId, SessionWriter>();
let listeningWindow: Window | undefined;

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

export function flushPlaybackSessionWrites(): void {
  for (const writer of writers) {
    writer.flush();
  }
}

/** Calls `listener` when the page is hidden or closed, in time to save, until you call what it gives. */
export function onPageLeave(listener: () => void): () => void {
  leaveListeners.add(listener);
  installFlushListeners();
  return () => leaveListeners.delete(listener);
}

function leavePage(): void {
  for (const listener of leaveListeners) {
    listener();
  }
  flushPlaybackSessionWrites();
}

function installFlushListeners(): void {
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

export function getPlaybackSessionPersistence(sessionId: PlaybackSessionId) {
  let writer = sessionWriters.get(sessionId);
  if (!writer) {
    writer = createPlaybackSessionPersistence(sessionId);
    sessionWriters.set(sessionId, writer);
  }
  return writer;
}

export function createNodeSessionPersistence(
  onError?: (error: unknown) => void
) {
  return createPlaybackSessionPersistence("node", onError);
}
