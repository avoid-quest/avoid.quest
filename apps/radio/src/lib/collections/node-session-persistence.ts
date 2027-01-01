import { createPacedMutations } from "@tanstack/react-db";
import type { Transaction } from "@tanstack/react-db";
import { Throttler } from "@tanstack/react-pacer";
import { toast } from "sonner";

import { whyNotSaved } from "@/lib/browser-storage";
import { reportFirstFailureOf } from "@/lib/report-failure";

import {
  playbackSessionsCollection,
  updatePlaybackSession,
} from "./playback-sessions";
import type { PlaybackSessionId } from "./playback-sessions";
import { installFlushListeners, PACE, writers } from "./session-writes";

export function createPlaybackSessionPersistence(
  sessionId: PlaybackSessionId,
  onError: (error: unknown) => void = reportFirstFailureOf(
    "persistPlaybackSession",
    { mode: sessionId }
  )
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
        const forget = () => {
          recoveries.delete(transaction);
          if (pending === transaction) {
            writers.delete(writer);
          }
        };
        const recoverFrom = (error: unknown) => {
          for (const recover of recoveries.get(transaction) ?? []) {
            recover();
          }
          forget();
          onError(error);
          toast.error(
            whyNotSaved(error, "Your mix settings could not be saved.")
          );
        };
        transaction.when("settled").then(forget, recoverFrom);
      }
    },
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
