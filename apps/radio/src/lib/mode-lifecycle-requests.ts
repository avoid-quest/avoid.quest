import { captureError } from "@avoid.quest/error";

import { PLAYBACK_SESSION_IDS } from "@/lib/collections/playback-sessions";
import type { PlaybackSessionId } from "@/lib/collections/playback-sessions";
import { getSettings } from "@/lib/collections/settings";
import type { SettingsRecord } from "@/lib/collections/settings";
import { normalizePlayerMode } from "@/lib/normalize-player-mode";

import { modeManager, waitForPlaybackSession } from "./mode-lifecycle-manager";
import type {
  ModeManager,
  ModeTransitionSnapshot,
} from "./mode-lifecycle-manager";
import { isPlaybackActionError } from "./playback-action-errors";

export type ModeLifecycleRequests = {
  requestMode: (value: string) => Promise<void>;
  synchronizeMode: (mode: PlaybackSessionId) => Promise<void>;
  getTransitionSnapshot: () => ModeTransitionSnapshot;
};

type CreateModeLifecycleRequestsOptions = {
  manager?: ModeManager;
  getCurrentSettings?: () => SettingsRecord | null | undefined;
};

function isPlaybackSessionId(value: string): value is PlaybackSessionId {
  return PLAYBACK_SESSION_IDS.some((sessionId) => sessionId === value);
}

function reportFailure(error: unknown, mode: string, operation: string): void {
  if (!isPlaybackActionError(error)) {
    captureError(error, { operation, surface: "ui", tags: { mode } });
  }
}

export function createModeLifecycleRequests({
  manager = modeManager,
  getCurrentSettings = getSettings,
}: CreateModeLifecycleRequestsOptions = {}): ModeLifecycleRequests {
  let queuedSynchronization: object | null = null;
  async function synchronize(mode: PlaybackSessionId): Promise<void> {
    await waitForPlaybackSession(mode);

    const settings = getCurrentSettings();
    if (settings && normalizePlayerMode(settings.player.mode) !== mode) {
      return;
    }

    const snapshot = manager.getSnapshot();
    if (snapshot.requestedMode === mode) {
      queuedSynchronization = null;
      return;
    }

    if (snapshot.phase === "activating" || snapshot.phase === "deactivating") {
      const request = {};
      queuedSynchronization = request;
      await manager.whenSettled();
      if (queuedSynchronization !== request) {
        return;
      }
      queuedSynchronization = null;
      return synchronize(mode);
    }

    if (snapshot.currentMode === mode) {
      return;
    }

    if (snapshot.currentMode === null && snapshot.phase === "inactive") {
      return manager.activateInitialMode(mode);
    }

    return manager.switchTo(mode, { commit: false });
  }

  return {
    getTransitionSnapshot: manager.getSnapshot,
    async requestMode(value: string) {
      if (!isPlaybackSessionId(value)) {
        return;
      }
      const { currentMode, phase, requestedMode } = manager.getSnapshot();
      if (requestedMode === value) {
        return;
      }

      try {
        if (currentMode === null && phase !== "inactive") {
          await manager.whenSettled();
        }
        await manager.switchTo(value);
      } catch (error) {
        reportFailure(error, value, "requestMode");
        throw error;
      }
    },
    async synchronizeMode(mode: PlaybackSessionId) {
      try {
        return await synchronize(mode);
      } catch (error) {
        reportFailure(error, mode, "synchronizeMode");
        throw error;
      }
    },
  };
}

export const modeLifecycleRequests = createModeLifecycleRequests();
