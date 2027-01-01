import { AppError, captureError } from "@avoid.quest/error";

import {
  getPlaybackSession,
  playbackSessionsCollection,
} from "@/lib/collections/playback-sessions";
import type { PlaybackSessionId } from "@/lib/collections/playback-sessions";
import { updatePlayerSettings } from "@/lib/collections/settings";
import { untilThere } from "@/lib/collections/until-there";

import { isPlaybackActionError } from "./playback-action-errors";
import { modeTransitionStore } from "./player/current.js";

type ModePhase = "inactive" | "activating" | "active" | "deactivating";

export type ModeLifecycle = {
  activate: () => Promise<void>;
  deactivate: () => Promise<void>;
  getPhase: () => ModePhase;
};

export type ModeTransitionSnapshot = {
  currentMode: PlaybackSessionId | null;
  requestedMode: PlaybackSessionId | null;
  phase: ModePhase;
  error: string | null;
};

type CreateModeManagerOptions = {
  initialMode?: PlaybackSessionId | null;
  lifecycles?: Record<PlaybackSessionId, ModeLifecycle>;
  commitMode?: (mode: PlaybackSessionId) => void;
};

type SwitchModeOptions = {
  commit?: boolean;
};

export type ModeManager = {
  getSnapshot: () => ModeTransitionSnapshot;
  subscribe: (listener: () => void) => () => void;
  activateInitialMode: (mode: PlaybackSessionId) => Promise<void>;
  switchTo: (
    nextMode: PlaybackSessionId,
    options?: SwitchModeOptions
  ) => Promise<void>;
  whenSettled: () => Promise<void>;
};

const MODE_TRANSITION_ERROR_MESSAGE = "Mode could not be changed. Try again.";
const MODE_STARTUP_ERROR_MESSAGE = "Playback mode could not start. Try again.";

function hasUserMessage(error: unknown): error is { userMessage: string } {
  return (
    typeof error === "object" &&
    error !== null &&
    "userMessage" in error &&
    typeof error.userMessage === "string"
  );
}

function getUserFacingErrorMessage(
  error: unknown,
  fallback = MODE_TRANSITION_ERROR_MESSAGE
): string {
  if (hasUserMessage(error)) {
    return error.userMessage;
  }
  return fallback;
}

export async function waitForPlaybackSession(
  mode: PlaybackSessionId
): Promise<void> {
  await playbackSessionsCollection.stateWhenReady();
  await untilThere(
    playbackSessionsCollection,
    () => getPlaybackSession(mode) !== undefined
  );
}

function createLifecycle(
  load: () => Promise<Pick<ModeLifecycle, "activate" | "deactivate">>
): ModeLifecycle {
  let phase: ModePhase = "inactive";
  let playback: Pick<ModeLifecycle, "activate" | "deactivate"> | undefined;

  return {
    async activate() {
      phase = "activating";
      try {
        playback = await load();
        await playback.activate();
        phase = "active";
      } catch (error) {
        phase = "inactive";
        throw error;
      }
    },
    async deactivate() {
      if (!playback) {
        return;
      }
      phase = "deactivating";
      try {
        await playback.deactivate();
        phase = "inactive";
      } catch (error) {
        phase = "active";
        throw error;
      }
    },
    getPhase() {
      return phase;
    },
  };
}

export const createModeLifecycleRegistry = (): Record<
  PlaybackSessionId,
  ModeLifecycle
> => ({
  dj: createLifecycle(async () => {
    const { djPlayback } = await import("./player/dj.js");
    return djPlayback;
  }),
  node: createLifecycle(async () => {
    const { getNodePlayback } = await import("./player/node.js");
    return getNodePlayback();
  }),
  single: createLifecycle(async () => {
    const { singlePlayback } = await import("./player/single.js");
    return singlePlayback;
  }),
});

function defaultCommitMode(mode: PlaybackSessionId): void {
  updatePlayerSettings(() => ({ mode }));
}

export function createModeManager({
  initialMode = null,
  lifecycles = createModeLifecycleRegistry(),
  commitMode = defaultCommitMode,
}: CreateModeManagerOptions = {}): ModeManager {
  let snapshot: ModeTransitionSnapshot = {
    currentMode: initialMode,
    error: null,
    phase: initialMode ? "active" : "inactive",
    requestedMode: null,
  };
  const listeners = new Set<() => void>();
  let settled: Promise<void> = Promise.resolve();

  function track(transition: Promise<void>): Promise<void> {
    settled = transition.then(
      () => undefined,
      () => undefined
    );
    return transition;
  }

  function emit(nextSnapshot: Partial<ModeTransitionSnapshot>): void {
    snapshot = { ...snapshot, ...nextSnapshot };
    for (const listener of listeners) {
      listener();
    }
  }

  async function restorePreviousMode(
    previousMode: PlaybackSessionId | null,
    activeModeToDeactivate: PlaybackSessionId | null = null
  ): Promise<void> {
    const cleanUp = async () => {
      if (activeModeToDeactivate) {
        await lifecycles[activeModeToDeactivate].deactivate();
      }
    };
    if (!previousMode) {
      await cleanUp().finally(() =>
        emit({ currentMode: null, phase: "inactive", requestedMode: null })
      );
      return;
    }
    await cleanUp().catch(() => undefined);
    await lifecycles[previousMode].activate();
    emit({
      currentMode: previousMode,
      phase: "active",
      requestedMode: null,
    });
  }

  async function rollbackModeSwitch(
    previousMode: PlaybackSessionId | null,
    activeModeToDeactivate: PlaybackSessionId | null
  ): Promise<void> {
    try {
      await restorePreviousMode(previousMode, activeModeToDeactivate);
    } catch (rollbackError) {
      if (!isPlaybackActionError(rollbackError)) {
        captureError(rollbackError, {
          operation: "restorePreviousMode",
          surface: "ui",
        });
      }
      emit({
        currentMode: previousMode,
        error: getUserFacingErrorMessage(rollbackError),
        phase: previousMode ? "active" : "inactive",
        requestedMode: null,
      });
    }
  }

  async function switchMode(
    nextMode: PlaybackSessionId,
    { commit = true }: SwitchModeOptions
  ): Promise<void> {
    if (snapshot.currentMode === nextMode && snapshot.phase === "active") {
      return;
    }

    const previousMode = snapshot.currentMode;
    let activatedNextMode = false;
    let nextModeActivationStarted = false;
    emit({ error: null, phase: "deactivating", requestedMode: nextMode });

    try {
      if (previousMode) {
        await lifecycles[previousMode].deactivate();
      }

      emit({ phase: "activating" });
      nextModeActivationStarted = true;
      await lifecycles[nextMode].activate();
      activatedNextMode = true;

      if (commit) {
        commitMode(nextMode);
      }
      emit({
        currentMode: nextMode,
        error: null,
        phase: "active",
        requestedMode: null,
      });
    } catch (error) {
      const message = getUserFacingErrorMessage(error);
      await rollbackModeSwitch(
        previousMode,
        activatedNextMode || nextModeActivationStarted ? nextMode : null
      );
      emit({ error: message });
      throw error;
    }
  }

  function isTransitionInProgress(): boolean {
    return snapshot.phase === "activating" || snapshot.phase === "deactivating";
  }

  return {
    activateInitialMode(mode: PlaybackSessionId): Promise<void> {
      if (snapshot.currentMode === mode || snapshot.phase !== "inactive") {
        return Promise.resolve();
      }
      return track(
        (async () => {
          emit({ error: null, phase: "activating", requestedMode: mode });
          try {
            await lifecycles[mode].activate();
            emit({ currentMode: mode, phase: "active", requestedMode: null });
          } catch (error) {
            emit({
              error: getUserFacingErrorMessage(
                error,
                MODE_STARTUP_ERROR_MESSAGE
              ),
              phase: "inactive",
              requestedMode: null,
            });
            throw error;
          }
        })()
      );
    },
    getSnapshot() {
      return snapshot;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    switchTo(
      nextMode: PlaybackSessionId,
      options: SwitchModeOptions = {}
    ): Promise<void> {
      if (isTransitionInProgress()) {
        return Promise.reject(
          new AppError({
            category: "validation",
            code: "MODE_TRANSITION_IN_PROGRESS",
            safeMessage: "Mode transition in progress",
          })
        );
      }
      return track(switchMode(nextMode, options));
    },
    whenSettled() {
      return settled;
    },
  };
}

export const modeManager = createModeManager();
modeManager.subscribe(() =>
  modeTransitionStore.setState(modeManager.getSnapshot)
);
