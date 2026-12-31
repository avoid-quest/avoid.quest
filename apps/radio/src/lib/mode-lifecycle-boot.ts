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
      // Only what a browser says of a file of Radio's own that it can't load.
      keepsWords: true,
      operation: "loadModeLifecycle",
      surface: "ui",
      tags: { mode },
    });
    throw error;
  }
  await synchronizeMode(mode);
}

/**
 * Starts the mode that the settings name now, unless it is on or on its way already. It tells when
 * that is done, also when it failed.
 */
export const startMode = (mode: PlaybackSessionId): Promise<void> =>
  runModeLifecycleSynchronization(mode, loadModeRequests).catch(
    // Both of its steps have told Sentry already.
    () => undefined
  );
