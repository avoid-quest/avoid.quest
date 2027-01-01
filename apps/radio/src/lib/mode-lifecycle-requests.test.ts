import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  mock,
  spyOn,
  test,
} from "bun:test";

import * as Sentry from "@sentry/core";

import { playbackSessionsCollection } from "@/lib/collections/playback-sessions";
import type { PlaybackSessionId } from "@/lib/collections/playback-sessions";
import { settingsCollection } from "@/lib/collections/settings";
import type { SettingsRecord } from "@/lib/collections/settings";
import { standIn } from "@/lib/test-values";

import { createModeManager } from "./mode-lifecycle-manager";
import type { ModeLifecycle } from "./mode-lifecycle-manager";
import { createModeLifecycleRequests } from "./mode-lifecycle-requests";
import {
  capturePlaybackActionError,
  reportPlaybackActionError,
} from "./playback-action-errors";

async function resetPlaybackSessions() {
  await playbackSessionsCollection.stateWhenReady();

  for (const sessionId of [...playbackSessionsCollection.state.keys()]) {
    playbackSessionsCollection.delete(sessionId);
  }
}

async function resetSettings() {
  await settingsCollection.stateWhenReady();

  for (const settingsId of [...settingsCollection.state.keys()]) {
    settingsCollection.delete(settingsId);
  }
}

function insertPlaybackSession(id: PlaybackSessionId) {
  playbackSessionsCollection.insert({
    activeChannelId: null,
    channels: [],
    crossfadePosition: 0.5,
    headphoneVolume: 1,
    id,
    masterVolume: 1,
  });
}

function insertSettings(mode: PlaybackSessionId) {
  settingsCollection.insert({
    id: "app-settings",
    player: {
      mode,
      restoreStateOnLoad: true,
    },
  });
}
function storeMode(mode: PlaybackSessionId) {
  settingsCollection.update("app-settings", (draft) => {
    draft.player.mode = mode;
  });
}
function flushTasks() {
  return jest.advanceTimersByTimeAsync(0);
}

function fakeLifecycle(): ModeLifecycle {
  return {
    activate: mock(() => Promise.resolve()),
    deactivate: mock(() => Promise.resolve()),
    getPhase: () => "inactive",
  };
}

function createCrossTabHarness() {
  for (const mode of ["dj", "node", "single"] as const) {
    insertPlaybackSession(mode);
  }
  const started = Promise.withResolvers<void>();
  const starting = Promise.withResolvers<void>();
  const lifecycles = {
    dj: {
      ...fakeLifecycle(),
      activate: mock(() => {
        starting.resolve();
        return started.promise;
      }),
    },
    node: fakeLifecycle(),
    single: fakeLifecycle(),
  };
  const commitMode = mock((_mode: PlaybackSessionId) => undefined);
  const manager = createModeManager({
    commitMode,
    initialMode: "single",
    lifecycles,
  });
  const switchTo = spyOn(manager, "switchTo");
  const requests = createModeLifecycleRequests({ manager });
  return {
    commitMode,
    lifecycles,
    manager,
    requests,
    started,
    starting: starting.promise,
    switchTo,
  };
}

beforeEach(async () => {
  await resetPlaybackSessions();
  await resetSettings();
  jest.useFakeTimers();
});
afterEach(async () => {
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
  await resetPlaybackSessions();
  await resetSettings();
});

describe("mode lifecycle requests", () => {
  test("reports synchronization failures after recovery and preserves the playback action's reporting owner", async () => {
    insertPlaybackSession("node");
    const enabled = spyOn(Sentry, "isEnabled").mockReturnValue(true);
    const capture = spyOn(Sentry, "captureException").mockReturnValue(
      "1234567890abcdef1234567890abcdef"
    );
    let failure = new Error("Mode module could not load");
    const inactive = {
      activate: () => Promise.resolve(),
      deactivate: () => Promise.resolve(),
      getPhase: () => "inactive" as const,
    };
    const manager = createModeManager({
      lifecycles: {
        dj: inactive,
        node: {
          ...inactive,
          activate: () => Promise.reject(failure),
        },
        single: inactive,
      },
    });
    const requests = createModeLifecycleRequests({ manager });
    try {
      await expect(requests.synchronizeMode("node")).rejects.toBe(failure);
      expect(capture).toHaveBeenCalledTimes(1);
      expect(manager.getSnapshot().phase).toBe("inactive");

      capture.mockClear();
      failure = Object.assign(
        new Error("Audio engine could not start"),
        reportPlaybackActionError(capturePlaybackActionError, {
          cause: new Error("Audio engine could not start"),
          code: "PLAYBACK_FAILED",
          mode: "node",
        })
      );
      await expect(requests.requestMode("node")).rejects.toBe(failure);
      expect(capture).toHaveBeenCalledTimes(1);

      capture.mockClear();
      const settingsFailure = new Error("Settings could not be read");
      const synchronization = createModeLifecycleRequests({
        getCurrentSettings: () => {
          throw settingsFailure;
        },
        manager,
      });
      await expect(synchronization.synchronizeMode("node")).rejects.toBe(
        settingsFailure
      );
      expect(capture).toHaveBeenCalledTimes(1);
      expect(capture.mock.calls[0]?.[0]).toBe(settingsFailure);
    } finally {
      capture.mockRestore();
      enabled.mockRestore();
    }
  });

  test("ignores invalid mode request values", async () => {
    const switchTo = mock((_mode: PlaybackSessionId) => Promise.resolve());
    const requests = createModeLifecycleRequests({
      manager: {
        activateInitialMode: mock((_mode: PlaybackSessionId) =>
          Promise.resolve()
        ),
        getSnapshot: mock(() => ({
          currentMode: "single" as const,
          error: null,
          phase: "active" as const,
          requestedMode: null,
        })),
        subscribe: mock((_listener: () => void) => () => undefined),
        switchTo,
        whenSettled: mock(() => Promise.resolve()),
      },
    });

    await requests.requestMode("");
    await requests.requestMode("unknown");
    await requests.requestMode("multiple");

    expect(switchTo).not.toHaveBeenCalled();
  });

  test("routes valid mode request values through the manager", async () => {
    const switchTo = mock((_mode: PlaybackSessionId) => Promise.resolve());
    const requests = createModeLifecycleRequests({
      manager: {
        activateInitialMode: mock((_mode: PlaybackSessionId) =>
          Promise.resolve()
        ),
        getSnapshot: mock(() => ({
          currentMode: "single" as const,
          error: null,
          phase: "active" as const,
          requestedMode: null,
        })),
        subscribe: mock((_listener: () => void) => () => undefined),
        switchTo,
        whenSettled: mock(() => Promise.resolve()),
      },
    });

    await requests.requestMode("node");

    expect(switchTo).toHaveBeenCalledWith("node");
  });

  test("does not re-request the mode already being switched to", async () => {
    const switchTo = mock((_mode: PlaybackSessionId) => Promise.resolve());
    const requests = createModeLifecycleRequests({
      manager: {
        activateInitialMode: mock((_mode: PlaybackSessionId) =>
          Promise.resolve()
        ),
        getSnapshot: mock(() => ({
          currentMode: "single" as const,
          error: null,
          phase: "deactivating" as const,
          requestedMode: "node" as const,
        })),
        subscribe: mock((_listener: () => void) => () => undefined),
        switchTo,
        whenSettled: mock(() => Promise.resolve()),
      },
    });

    await requests.requestMode("node");
    await requests.requestMode("dj");

    expect(switchTo).toHaveBeenCalledTimes(1);
    expect(switchTo).toHaveBeenCalledWith("dj");
  });

  test("cancels stale runtime synchronization after settings change", async () => {
    insertPlaybackSession("node");
    insertSettings("dj");
    const activateInitialMode = mock((_mode: PlaybackSessionId) =>
      Promise.resolve()
    );
    const switchTo = mock((_mode: PlaybackSessionId) => Promise.resolve());
    const requests = createModeLifecycleRequests({
      manager: {
        activateInitialMode,
        getSnapshot: mock(() => ({
          currentMode: "single" as const,
          error: null,
          phase: "active" as const,
          requestedMode: null,
        })),
        subscribe: mock((_listener: () => void) => () => undefined),
        switchTo,
        whenSettled: mock(() => Promise.resolve()),
      },
    });

    await requests.synchronizeMode("node");

    expect(activateInitialMode).not.toHaveBeenCalled();
    expect(switchTo).not.toHaveBeenCalled();
  });

  test("switches to a legacy stored mode's replacement without committing", async () => {
    insertPlaybackSession("node");
    const switchTo = mock(
      (_mode: PlaybackSessionId, _options?: { commit?: boolean }) =>
        Promise.resolve()
    );
    const requests = createModeLifecycleRequests({
      getCurrentSettings: () =>
        standIn<SettingsRecord>({
          id: "app-settings",
          player: { mode: "multiple", restoreStateOnLoad: true },
        }),
      manager: {
        activateInitialMode: mock((_mode: PlaybackSessionId) =>
          Promise.resolve()
        ),
        getSnapshot: mock(() => ({
          currentMode: "single" as const,
          error: null,
          phase: "active" as const,
          requestedMode: null,
        })),
        subscribe: mock((_listener: () => void) => () => undefined),
        switchTo,
        whenSettled: mock(() => Promise.resolve()),
      },
    });

    await requests.synchronizeMode("node");

    expect(switchTo).toHaveBeenCalledWith("node", { commit: false });
  });

  test("activates a legacy stored mode as its replacement without committing", async () => {
    insertPlaybackSession("node");
    const activateInitialMode = mock((_mode: PlaybackSessionId) =>
      Promise.resolve()
    );
    const switchTo = mock((_mode: PlaybackSessionId) => Promise.resolve());
    const requests = createModeLifecycleRequests({
      getCurrentSettings: () =>
        standIn<SettingsRecord>({
          id: "app-settings",
          player: { mode: "multiple", restoreStateOnLoad: true },
        }),
      manager: {
        activateInitialMode,
        getSnapshot: mock(() => ({
          currentMode: null,
          error: null,
          phase: "inactive" as const,
          requestedMode: null,
        })),
        subscribe: mock((_listener: () => void) => () => undefined),
        switchTo,
        whenSettled: mock(() => Promise.resolve()),
      },
    });

    await requests.synchronizeMode("node");

    expect(activateInitialMode).toHaveBeenCalledWith("node");
    expect(switchTo).not.toHaveBeenCalled();
  });
});

describe("settings synchronization during a transition", () => {
  test("follows a mode another tab picks while DJ still starts", async () => {
    insertSettings("dj");
    const { commitMode, lifecycles, manager, requests, started, starting } =
      createCrossTabHarness();

    const toDj = requests.synchronizeMode("dj");
    await starting;
    storeMode("node");
    const toNode = requests.synchronizeMode("node");
    await flushTasks();
    started.resolve();
    await toDj;
    await toNode;

    expect(manager.getSnapshot()).toMatchObject({
      currentMode: "node",
      error: null,
      phase: "active",
      requestedMode: null,
    });
    expect(lifecycles.dj.activate).toHaveBeenCalledTimes(1);
    expect(lifecycles.dj.deactivate).toHaveBeenCalledTimes(1);
    expect(lifecycles.node.activate).toHaveBeenCalledTimes(1);
    expect(commitMode).not.toHaveBeenCalled();
  });

  test("replays only the newest of several changes made during one transition", async () => {
    insertSettings("dj");
    const { lifecycles, manager, requests, started, starting, switchTo } =
      createCrossTabHarness();

    const toDj = requests.synchronizeMode("dj");
    await starting;
    storeMode("node");
    const toNode = requests.synchronizeMode("node");
    storeMode("single");
    const toSingle = requests.synchronizeMode("single");
    await flushTasks();
    started.resolve();
    await Promise.all([toDj, toNode, toSingle]);

    expect(lifecycles.node.activate).not.toHaveBeenCalled();
    expect(switchTo.mock.calls).toEqual([
      ["dj", { commit: false }],
      ["single", { commit: false }],
    ]);
    expect(manager.getSnapshot()).toMatchObject({
      currentMode: "single",
      phase: "active",
    });
  });

  test("a change back to the mode being started drops the queued change", async () => {
    insertSettings("dj");
    const { lifecycles, manager, requests, started, starting, switchTo } =
      createCrossTabHarness();

    const toDj = requests.synchronizeMode("dj");
    await starting;
    await requests.synchronizeMode("dj");
    storeMode("node");
    const toNode = requests.synchronizeMode("node");
    await flushTasks();
    storeMode("dj");
    await requests.synchronizeMode("dj");
    started.resolve();
    await Promise.all([toDj, toNode]);
    await requests.synchronizeMode("dj");

    expect(switchTo).toHaveBeenCalledTimes(1);
    expect(lifecycles.dj.activate).toHaveBeenCalledTimes(1);
    expect(lifecycles.node.activate).not.toHaveBeenCalled();
    expect(manager.getSnapshot()).toMatchObject({
      currentMode: "dj",
      phase: "active",
    });
  });

  test("a queued change stays dropped when the settings are cleared", async () => {
    insertSettings("dj");
    const { lifecycles, manager, requests, started, starting } =
      createCrossTabHarness();

    const toDj = requests.synchronizeMode("dj");
    await starting;
    storeMode("node");
    const toNode = requests.synchronizeMode("node");
    await flushTasks();
    storeMode("dj");
    await requests.synchronizeMode("dj");
    await resetSettings();
    started.resolve();
    await Promise.all([toDj, toNode]);

    expect(lifecycles.node.activate).not.toHaveBeenCalled();
    expect(manager.getSnapshot()).toMatchObject({
      currentMode: "dj",
      phase: "active",
    });
  });

  test("what somebody chooses while the first mode starts comes after it", async () => {
    const starting = Promise.withResolvers<void>();
    const lifecycles = {
      dj: fakeLifecycle(),
      node: fakeLifecycle(),
      single: { ...fakeLifecycle(), activate: mock(() => starting.promise) },
    };
    const manager = createModeManager({
      commitMode: () => undefined,
      lifecycles,
    });
    const requests = createModeLifecycleRequests({ manager });
    const first = manager.activateInitialMode("single");
    const toDj = requests.requestMode("dj");
    await flushTasks();
    expect(lifecycles.dj.activate).not.toHaveBeenCalled();

    starting.resolve();
    await Promise.all([first, toDj]);
    expect(lifecycles.single.deactivate).toHaveBeenCalledTimes(1);
    expect(manager.getSnapshot()).toMatchObject({
      currentMode: "dj",
      error: null,
      phase: "active",
    });
  });

  test("replays a change made while a requested mode fails to start", async () => {
    insertSettings("single");
    const { commitMode, lifecycles, manager, requests, starting, started } =
      createCrossTabHarness();
    const toDj = requests.requestMode("dj");
    await starting;
    await expect(requests.requestMode("node")).rejects.toThrow(
      "Mode transition in progress"
    );
    storeMode("node");
    const toNode = requests.synchronizeMode("node");
    await flushTasks();
    started.reject(new Error("The audio engine could not start"));
    await expect(toDj).rejects.toThrow("The audio engine could not start");
    await toNode;

    expect(lifecycles.single.activate).toHaveBeenCalledTimes(1);
    expect(lifecycles.node.activate).toHaveBeenCalledTimes(1);
    expect(commitMode).not.toHaveBeenCalled();
    expect(manager.getSnapshot()).toMatchObject({
      currentMode: "node",
      error: null,
      phase: "active",
    });
  });
});
