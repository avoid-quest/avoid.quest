import { captureError } from "@avoid.quest/error";

import type { PlaybackSessionId } from "@/lib/collections/playback-sessions";

import type { ModeLifecycleRequests } from "./mode-lifecycle-requests";

/** The code that starts and changes modes. */
export const loadModeRequests = async (): Promise<ModeLifecycleRequests> => {
  const { modeLifecycleRequests } = await import("./mode-lifecycle-requests");
  return modeLifecycleRequests;
};

/**
 * Loads mode-lifecycle requests (usually via dynamic import) then synchronizes.
 * Import failures are reported as `loadModeLifecycle`; synchronizeMode owns its
 * own failure reporting.
 */
export async function runModeLifecycleSynchronization(
  mode: PlaybackSessionId,
  loadRequests: () => Promise<Pick<ModeLifecycleRequests, "synchronizeMode">>
): Promise<void> {
  let synchronizeMode: ModeLifecycleRequests["synchronizeMode"];
  try {
    ({ synchronizeMode } = await loadRequests());
  } catch (error) {
    captureError(error, {
      operation: "loadModeLifecycle",
      surface: "ui",
      tags: { mode },
    });
    throw error;
  }
  await synchronizeMode(mode);
}

let last: { mode: PlaybackSessionId; started: Promise<void> } | undefined;

/**
 * Starts the mode that the settings name now, once for each time that they name another. It tells
 * when that is done, also when it failed.
 */
export function startMode(mode: PlaybackSessionId): Promise<void> {
  if (mode !== last?.mode) {
    const started = runModeLifecycleSynchronization(
      mode,
      loadModeRequests
    ).catch((error: unknown) => {
      console.error("[radio] Failed to synchronize playback mode:", error);
    });
    last = { mode, started };
  }
  return last.started;
}
