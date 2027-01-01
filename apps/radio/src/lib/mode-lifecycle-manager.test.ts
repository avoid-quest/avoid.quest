import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";

import { JSDOM } from "jsdom";

import {
  createDefaultChannel,
  DECK_A_CHANNEL_ID,
  DECK_B_CHANNEL_ID,
  playbackSessionsCollection,
} from "@/lib/collections/playback-sessions";
import type { PlaybackSessionId } from "@/lib/collections/playback-sessions";
import { settingsCollection } from "@/lib/collections/settings";
import { nodeGraphSchema } from "@/lib/node-graph/schema";
import {
  getPlaybackChannelRuntime,
  resetAllPlaybackRuntime,
} from "@/lib/stores/playback-runtime-store";
import { standIn } from "@/lib/test-values";

import {
  createModeLifecycleRegistry,
  createModeManager,
} from "./mode-lifecycle-manager";
import type { ModeLifecycle } from "./mode-lifecycle-manager";
import { createModeLifecycleRequests } from "./mode-lifecycle-requests";
import { modes, pausePlayer } from "./player/current";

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
function insertNodeSession() {
  playbackSessionsCollection.insert({
    activeChannelId: null,
    channels: [],
    crossfadePosition: 0.5,
    graph: nodeGraphSchema.parse({
      edges: [
        {
          id: "station-1->speakers",
          source: "station-1",
          sourceHandle: "out:audio:main",
          target: "speakers",
          targetHandle: "in:audio:main",
        },
      ],
      nodes: [
        {
          data: {
            radio: {
              id: "station-1",
              name: "Station 1",
              streamUrl: "https://radio.example/station.mp3",
            },
          },
          id: "station-1",
          position: { x: 0, y: 0 },
          type: "station",
        },
        {
          data: {},
          id: "speakers",
          position: { x: 480, y: 0 },
          type: "speakers",
        },
      ],
      version: 3,
    }),
    headphoneVolume: 1,
    id: "node",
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

const STATION = {
  id: "station-1",
  name: "Station 1",
  streamUrl: "https://radio.example/station.mp3",
};
const onChannels = () => Object.keys(modes.player?.mix.channels ?? {});
const { window: page } = new JSDOM("", { url: "https://radio.test" });
const globals = [
  "document",
  "HTMLElement",
  "HTMLMediaElement",
  "HTMLVideoElement",
] as const;
const before = globals.map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const
);
beforeAll(() => {
  for (const name of globals) {
    Object.defineProperty(globalThis, name, {
      configurable: true,
      value: page[name],
      writable: true,
    });
  }
});
afterAll(() => {
  for (const [name, descriptor] of before) {
    if (descriptor) {
      Object.defineProperty(globalThis, name, descriptor);
    } else {
      Reflect.deleteProperty(globalThis, name);
    }
  }
});

beforeEach(async () => {
  await resetPlaybackSessions();
  await resetSettings();
  resetAllPlaybackRuntime();
});

afterEach(async () => {
  await Promise.all(
    Object.values(opened ?? {}).map((mode) => mode.deactivate())
  );
  opened = undefined;
  await resetPlaybackSessions();
  await resetSettings();
  resetAllPlaybackRuntime();
});

let opened: ReturnType<typeof createModeLifecycleRegistry> | undefined;
const realModes = () => {
  opened = createModeLifecycleRegistry();
  return opened;
};

const lifecycle = (): ModeLifecycle => ({
  activate: mock(() => Promise.resolve()),
  deactivate: mock(() => Promise.resolve()),
  getPhase: () => "inactive",
});

describe("mode lifecycle manager", () => {
  test("serializes transitions while a mode starts and rolls back a failed activation in order", async () => {
    const order: string[] = [];
    const starting = Promise.withResolvers<void>();
    const named = (
      mode: PlaybackSessionId,
      activate: () => Promise<void> = () => Promise.resolve()
    ): ModeLifecycle => ({
      activate: () => {
        order.push(`${mode}:activate`);
        return activate();
      },
      deactivate: () => {
        order.push(`${mode}:deactivate`);
        return Promise.resolve();
      },
      getPhase: () => "inactive",
    });
    const commitMode = mock(() => undefined);
    const manager = createModeManager({
      commitMode,
      initialMode: "single",
      lifecycles: {
        dj: named("dj", () => starting.promise),
        node: named("node"),
        single: named("single"),
      },
    });
    const transition = manager.switchTo("dj");
    await Promise.resolve();
    await Promise.resolve();

    expect(manager.getSnapshot()).toMatchObject({
      phase: "activating",
      requestedMode: "dj",
    });
    await expect(manager.switchTo("node")).rejects.toThrow(
      "Mode transition in progress"
    );
    starting.reject(new Error("DJ activation interrupted"));
    await expect(transition).rejects.toThrow("DJ activation interrupted");

    expect(order).toEqual([
      "single:deactivate",
      "dj:activate",
      "dj:deactivate",
      "single:activate",
    ]);
    expect(commitMode).not.toHaveBeenCalled();
    expect(manager.getSnapshot()).toMatchObject({
      currentMode: "single",
      error: "Mode could not be changed. Try again.",
      phase: "active",
      requestedMode: null,
    });
  });

  test("routes startup mode activation through the lifecycle boundary", async () => {
    insertPlaybackSession("node");
    const activateInitialMode = mock((_mode: string) => Promise.resolve());
    const switchTo = mock((_mode: string) => Promise.resolve());
    const manager = {
      activateInitialMode,
      getSnapshot: () => ({
        currentMode: null,
        error: null,
        phase: "inactive" as const,
        requestedMode: null,
      }),
      subscribe: mock((_listener: () => void) => () => undefined),
      switchTo,
      whenSettled: mock(() => Promise.resolve()),
    };

    await createModeLifecycleRequests({ manager }).synchronizeMode("node");

    expect(activateInitialMode).toHaveBeenCalledWith("node");
    expect(switchTo).not.toHaveBeenCalled();
  });

  test.each(["startup", "switch"] as const)(
    "DJ mode brings decks and mixer to the player, on %s",
    async (entry) => {
      playbackSessionsCollection.insert({
        activeChannelId: null,
        channels: [
          {
            ...createDefaultChannel(DECK_A_CHANNEL_ID, "deck-a", 0),
            radio: STATION,
          },
          createDefaultChannel(DECK_B_CHANNEL_ID, "deck-b", 1),
        ],
        crossfadePosition: 0.25,
        headphoneVolume: 0.65,
        id: "dj",
        masterVolume: 0.7,
      });
      insertPlaybackSession("single");
      const commitMode = mock(() => undefined);
      const manager = createModeManager({
        commitMode,
        initialMode: entry === "startup" ? null : "single",
        lifecycles: realModes(),
      });
      if (entry === "startup") {
        insertSettings("dj");
        await createModeLifecycleRequests({ manager }).synchronizeMode("dj");
        expect(commitMode).not.toHaveBeenCalled();
      } else {
        await manager.switchTo("dj");
        expect(commitMode).toHaveBeenCalledWith("dj");
      }
      const { mix, state } = modes.player ?? {};
      expect(mix).toMatchObject({
        crossfader: 0.25,
        outputs: { cue: { volume: 0.65 }, main: { volume: 0.7 } },
      });
      expect(state?.channels["deck-a"]).toMatchObject({
        item: { radio: STATION },
        paused: true,
      });
      expect(manager.getSnapshot()).toMatchObject({
        currentMode: "dj",
        phase: "active",
        requestedMode: null,
      });
      await manager.switchTo("single");
      expect(onChannels()).not.toContain("deck-a");
    }
  );

  test("Node brings its patch to the player, silent, and takes it along when it goes", async () => {
    insertPlaybackSession("single");
    insertNodeSession();
    const commitMode = mock((_mode: PlaybackSessionId) => undefined);
    const manager = createModeManager({
      commitMode,
      initialMode: "single",
      lifecycles: realModes(),
    });
    await manager.switchTo("node");
    expect(onChannels()).toContain("n:station-1");
    expect(modes.player?.state.channels["n:station-1"]?.paused).toBe(true);
    expect(commitMode).toHaveBeenCalledWith("node");
    expect(manager.getSnapshot()).toMatchObject({
      currentMode: "node",
      phase: "active",
    });
    await manager.switchTo("single");
    expect(onChannels()).not.toContain("n:station-1");
    expect(getPlaybackChannelRuntime("n:station-1")).toMatchObject({
      isPlaying: false,
      soundId: null,
    });
  });

  test("a page that goes away pauses what plays, to go on from there when it comes back", () => {
    const pause = mock(() => undefined);
    modes.player = standIn<NonNullable<typeof modes.player>>({ pause });
    try {
      pausePlayer();
      expect(pause).toHaveBeenCalledTimes(1);
    } finally {
      modes.player = undefined;
    }
  });

  test("a node session that is not ready rolls back without committing", async () => {
    insertPlaybackSession("single");
    const commitMode = mock((_mode: PlaybackSessionId) => undefined);
    const manager = createModeManager({
      commitMode,
      initialMode: "single",
      lifecycles: realModes(),
    });

    await expect(manager.switchTo("node")).rejects.toThrow(
      "Node playback session is not ready"
    );

    expect(commitMode).not.toHaveBeenCalled();
    expect(manager.getSnapshot()).toMatchObject({
      currentMode: "single",
      phase: "active",
    });
  });

  test("coalesces duplicate startup synchronization for the same mode", async () => {
    insertPlaybackSession("node");
    const activating = Promise.withResolvers<void>();
    const releaseActivation = Promise.withResolvers<void>();
    const activateNode = mock(async () => {
      activating.resolve();
      await releaseActivation.promise;
    });
    const manager = createModeManager({
      lifecycles: {
        dj: {
          activate: mock(() => Promise.resolve()),
          deactivate: mock(() => Promise.resolve()),
          getPhase: () => "inactive",
        },
        node: {
          activate: activateNode,
          deactivate: mock(() => Promise.resolve()),
          getPhase: () => "inactive",
        },
        single: {
          activate: mock(() => Promise.resolve()),
          deactivate: mock(() => Promise.resolve()),
          getPhase: () => "inactive",
        },
      },
    });
    const requests = createModeLifecycleRequests({ manager });

    const firstSynchronization = requests.synchronizeMode("node");
    await activating.promise;
    expect(manager.getSnapshot()).toMatchObject({
      currentMode: null,
      phase: "activating",
      requestedMode: "node",
    });

    await requests.synchronizeMode("node");
    expect(activateNode).toHaveBeenCalledTimes(1);

    releaseActivation.resolve();
    await firstSynchronization;
  });

  test("waits for startup playback session readiness before activating mode", async () => {
    const activateInitialMode = mock((_mode: string) => Promise.resolve());
    const switchTo = mock((_mode: string) => Promise.resolve());
    const getSnapshot = mock(() => ({
      currentMode: null,
      error: null,
      phase: "inactive" as const,
      requestedMode: null,
    }));
    const manager = {
      activateInitialMode,
      getSnapshot,
      subscribe: mock((_listener: () => void) => () => undefined),
      switchTo,
      whenSettled: mock(() => Promise.resolve()),
    };

    const activation = createModeLifecycleRequests({ manager }).synchronizeMode(
      "node"
    );
    await Promise.resolve();
    await Promise.resolve();

    expect(getSnapshot).not.toHaveBeenCalled();
    expect(activateInitialMode).not.toHaveBeenCalled();

    insertPlaybackSession("node");
    await activation;

    expect(activateInitialMode).toHaveBeenCalledWith("node");
    expect(switchTo).not.toHaveBeenCalled();
  });

  test("cancels stale mode synchronization after session readiness wait", async () => {
    await settingsCollection.stateWhenReady();
    insertSettings("node");
    const activateInitialMode = mock((_mode: string) => Promise.resolve());
    const switchTo = mock((_mode: string) => Promise.resolve());
    const manager = {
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
    };

    const synchronization = createModeLifecycleRequests({
      manager,
    }).synchronizeMode("node");
    await Promise.resolve();
    await Promise.resolve();

    settingsCollection.update("app-settings", (draft) => {
      draft.player.mode = "dj";
    });
    insertPlaybackSession("node");
    await synchronization;

    expect(manager.getSnapshot).not.toHaveBeenCalled();
    expect(activateInitialMode).not.toHaveBeenCalled();
    expect(switchTo).not.toHaveBeenCalled();
  });

  test("rejects concurrent mode switch requests through the lifecycle boundary", async () => {
    const releaseActivation = Promise.withResolvers<void>();
    const committedModes: string[] = [];
    const manager = createModeManager({
      commitMode: mock((mode: string) => {
        committedModes.push(mode);
      }),
      initialMode: "single",
      lifecycles: {
        dj: {
          activate: mock(() => Promise.resolve()),
          deactivate: mock(() => Promise.resolve()),
          getPhase: () => "inactive",
        },
        node: {
          activate: mock(async () => {
            await releaseActivation.promise;
          }),
          deactivate: mock(() => Promise.resolve()),
          getPhase: () => "inactive",
        },
        single: {
          activate: mock(() => Promise.resolve()),
          deactivate: mock(() => Promise.resolve()),
          getPhase: () => "inactive",
        },
      },
    });

    const firstSwitch = manager.switchTo("node");

    await Promise.resolve();
    await Promise.resolve();
    expect(manager.getSnapshot()).toMatchObject({
      currentMode: "single",
      phase: "activating",
      requestedMode: "node",
    });
    expect(committedModes).toEqual([]);

    await expect(manager.switchTo("dj")).rejects.toThrow(
      "Mode transition in progress"
    );

    releaseActivation.resolve();
    await firstSwitch;

    expect(manager.getSnapshot()).toMatchObject({
      currentMode: "node",
      phase: "active",
    });
    expect(committedModes).toEqual(["node"]);
  });

  test("a switch that follows the settings leaves them alone", async () => {
    const commitMode = mock((_mode: PlaybackSessionId) => undefined);
    const manager = createModeManager({
      commitMode,
      initialMode: "single",
      lifecycles: { dj: lifecycle(), node: lifecycle(), single: lifecycle() },
    });

    await manager.switchTo("node", { commit: false });

    expect(commitMode).not.toHaveBeenCalled();
    expect(manager.getSnapshot()).toMatchObject({
      currentMode: "node",
      phase: "active",
    });
  });

  test("rolls back to the previous active mode when activation fails", async () => {
    const commitMode = mock((_mode: string) => undefined);
    const singleActivate = mock(() => Promise.resolve());
    const manager = createModeManager({
      commitMode,
      initialMode: "single",
      lifecycles: {
        dj: {
          activate: mock(() => Promise.resolve()),
          deactivate: mock(() => Promise.resolve()),
          getPhase: () => "inactive",
        },
        node: {
          activate: mock(() => Promise.reject(new Error("activation failed"))),
          deactivate: mock(() => Promise.resolve()),
          getPhase: () => "inactive",
        },
        single: {
          activate: singleActivate,
          deactivate: mock(() => Promise.resolve()),
          getPhase: () => "inactive",
        },
      },
    });

    await expect(manager.switchTo("node")).rejects.toThrow("activation failed");

    expect(manager.getSnapshot()).toMatchObject({
      currentMode: "single",
      phase: "active",
    });
    expect(singleActivate).toHaveBeenCalledTimes(1);
    expect(commitMode).not.toHaveBeenCalled();
  });

  test("deactivates the newly activated mode before rolling back when commit fails", async () => {
    const singleActivate = mock(() => Promise.resolve());
    const nodeDeactivate = mock(() => Promise.resolve());
    const commitMode = mock(() => {
      throw new Error("settings commit failed");
    });
    const manager = createModeManager({
      commitMode,
      initialMode: "single",
      lifecycles: {
        dj: {
          activate: mock(() => Promise.resolve()),
          deactivate: mock(() => Promise.resolve()),
          getPhase: () => "inactive",
        },
        node: {
          activate: mock(() => Promise.resolve()),
          deactivate: nodeDeactivate,
          getPhase: () => "inactive",
        },
        single: {
          activate: singleActivate,
          deactivate: mock(() => Promise.resolve()),
          getPhase: () => "inactive",
        },
      },
    });

    await expect(manager.switchTo("node")).rejects.toThrow(
      "settings commit failed"
    );

    expect(nodeDeactivate).toHaveBeenCalledTimes(1);
    expect(singleActivate).toHaveBeenCalledTimes(1);
    expect(manager.getSnapshot()).toMatchObject({
      currentMode: "single",
      error: "Mode could not be changed. Try again.",
      phase: "active",
    });
  });

  test("restores the previous mode when failed-mode cleanup errors during rollback", async () => {
    const singleActivate = mock(() => Promise.resolve());
    const nodeDeactivate = mock(() =>
      Promise.reject(new Error("cleanup failed"))
    );
    const manager = createModeManager({
      commitMode: mock(() => {
        throw new Error("settings commit failed");
      }),
      initialMode: "single",
      lifecycles: {
        dj: {
          activate: mock(() => Promise.resolve()),
          deactivate: mock(() => Promise.resolve()),
          getPhase: () => "inactive",
        },
        node: {
          activate: mock(() => Promise.resolve()),
          deactivate: nodeDeactivate,
          getPhase: () => "inactive",
        },
        single: {
          activate: singleActivate,
          deactivate: mock(() => Promise.resolve()),
          getPhase: () => "inactive",
        },
      },
    });

    await expect(manager.switchTo("node")).rejects.toThrow(
      "settings commit failed"
    );

    expect(nodeDeactivate).toHaveBeenCalledTimes(1);
    expect(singleActivate).toHaveBeenCalledTimes(1);
    expect(manager.getSnapshot()).toMatchObject({
      currentMode: "single",
      error: "Mode could not be changed. Try again.",
      phase: "active",
    });
  });

  test("surfaces safe mode transition errors without leaking implementation details", async () => {
    const manager = createModeManager({
      commitMode: mock(() => undefined),
      initialMode: "single",
      lifecycles: {
        dj: {
          activate: mock(() => Promise.resolve()),
          deactivate: mock(() => Promise.resolve()),
          getPhase: () => "inactive",
        },
        node: {
          activate: mock(() =>
            Promise.reject(
              new Error(
                "Failed to execute 'linearRampToValueAtTime' on 'AudioParam'"
              )
            )
          ),
          deactivate: mock(() => Promise.resolve()),
          getPhase: () => "inactive",
        },
        single: {
          activate: mock(() => Promise.resolve()),
          deactivate: mock(() => Promise.resolve()),
          getPhase: () => "inactive",
        },
      },
    });

    await expect(manager.switchTo("node")).rejects.toThrow(
      "linearRampToValueAtTime"
    );

    expect(manager.getSnapshot().error).toBe(
      "Mode could not be changed. Try again."
    );
  });

  test("keeps failed initial activation retryable without committing mode state", async () => {
    let shouldFailActivation = true;
    const activateSingle = mock(() => {
      if (shouldFailActivation) {
        shouldFailActivation = false;
        return Promise.reject(new Error("session is not ready"));
      }
      return Promise.resolve();
    });
    const commitMode = mock((_mode: string) => undefined);
    const manager = createModeManager({
      commitMode,
      lifecycles: {
        dj: {
          activate: mock(() => Promise.resolve()),
          deactivate: mock(() => Promise.resolve()),
          getPhase: () => "inactive",
        },
        node: {
          activate: mock(() => Promise.resolve()),
          deactivate: mock(() => Promise.resolve()),
          getPhase: () => "inactive",
        },
        single: {
          activate: activateSingle,
          deactivate: mock(() => Promise.resolve()),
          getPhase: () => "inactive",
        },
      },
    });

    await expect(manager.activateInitialMode("single")).rejects.toThrow(
      "session is not ready"
    );

    expect(manager.getSnapshot()).toMatchObject({
      currentMode: null,
      error: "Playback mode could not start. Try again.",
      phase: "inactive",
    });
    expect(commitMode).not.toHaveBeenCalled();

    await manager.activateInitialMode("single");

    expect(activateSingle).toHaveBeenCalledTimes(2);
    expect(commitMode).not.toHaveBeenCalled();
    expect(manager.getSnapshot()).toMatchObject({
      currentMode: "single",
      error: null,
      phase: "active",
    });
  });
});
