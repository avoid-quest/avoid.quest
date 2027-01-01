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
import { installFlushListeners, PACE, writers } from "./session-writes";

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
const sessionWriters = new Map<PlaybackSessionId, SessionWriter>();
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
