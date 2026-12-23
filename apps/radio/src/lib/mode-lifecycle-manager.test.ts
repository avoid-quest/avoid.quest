import {
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";

import { toast } from "sonner";

import type { AudioEngineFacade, AudioManager } from "@/lib/audio";
import {
  createDefaultChannel,
  DECK_A_CHANNEL_ID,
  DECK_B_CHANNEL_ID,
  playbackSessionsCollection,
  SINGLE_ACTIVE_CHANNEL_ID,
} from "@/lib/collections/playback-sessions";
import type { PlaybackSessionId } from "@/lib/collections/playback-sessions";
import { settingsCollection } from "@/lib/collections/settings";
import { nodeGraphSchema } from "@/lib/node-graph/schema";
import {
  getPlaybackChannelRuntime,
  resetAllPlaybackRuntime,
  setPlaybackChannelRuntime,
} from "@/lib/stores/playback-runtime-store";

import {
  createModeLifecycleRegistry,
  createModeManager,
  resetPlaybackLifecycleState,
} from "./mode-lifecycle-manager";
import type { ModeLifecycle } from "./mode-lifecycle-manager";
import { createModeLifecycleRequests } from "./mode-lifecycle-requests";
import { getNodePlayback } from "./node-playback";
import type { OutputRouting } from "./output-routing";
import type { PlaybackActionContext } from "./playback-action-context";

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

/** A node session with one Station wired to Speakers. */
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
      version: 2,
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

type ChannelActivationSoundIdOption = string | { soundId?: string };

function getActivatedSoundId(
  channelId: string,
  optionsOrSoundId?: ChannelActivationSoundIdOption
): string {
  if (typeof optionsOrSoundId === "string") {
    return optionsOrSoundId;
  }
  return optionsOrSoundId?.soundId ?? `sound:${channelId}`;
}

/** Contexts whose Node playback may be live on the shared node store. */
const testContexts: PlaybackActionContext[] = [];

function createModeLifecycleTestContext() {
  const audioEngine = {
    playback: {
      pause: mock((_soundId: string) => undefined),
      play: mock(async (_soundId: string, _volume?: number) => undefined),
      refreshStreamUrl: mock(
        async (_soundId: string, _newUrl: string, _seekPosition?: number) =>
          undefined
      ),
      seek: mock((_soundId: string, _position: number) => undefined),
    },
    volume: {
      setChannelVolume: mock((_soundId: string, _volume: number) => undefined),
      setMasterVolume: mock((_volume: number) => undefined),
    },
  } satisfies AudioEngineFacade;

  const context = {
    audio: {
      cleanupSound: mock((_soundId: string) => undefined),
      discardFailedEffectsRuntime: () => undefined,
      hasSound: mock((_soundId: string) => false),
      pauseSound: mock((_soundId: string) => undefined),
      playSound: mock(async (_soundId: string, _volume: number) => undefined),
      reconcileEffects: mock(async () => ({
        backend: null,
        ready: false,
        status: "inactive" as const,
      })),
      setGlobalVolume: mock((_volume: number) => undefined),
      setMainDelay: mock((_delayMs: number) => undefined),
      setVolume: mock((_soundId: string, _volume: number) => undefined),
      subscribeEffectsCapacityFreed: () => () => undefined,
      subscribeEffectsRuntimeOutcome: () => () => undefined,
    } as unknown as AudioManager,
    audioEngine,
    channels: {
      activate: mock(
        (
          _sessionId,
          channelId,
          _radio,
          optionsOrSoundId?: ChannelActivationSoundIdOption
        ) => {
          const soundId = getActivatedSoundId(channelId, optionsOrSoundId);
          setPlaybackChannelRuntime(channelId, () => ({ soundId }));
          return soundId;
        }
      ),
      deactivate: mock((_channelId: string) => undefined),
      deactivateAll: mock(() => undefined),
      setMuted: mock((_sessionId, _channelId, _muted) => undefined),
      setPan: mock((_sessionId, _channelId, _pan) => undefined),
      setSpeed: mock((_sessionId, _channelId, _speed) => undefined),
      setVolume: mock((_sessionId, _channelId, _volume) => undefined),
      subscribeRuntime: mock((_sessionId, _channelId, _soundId) => undefined),
    },
    getMainOutputRouter: () => null,
    lifecycle: { mainOutputSettingsApplied: true },
    reportError: mock(() => undefined),
    resetAudioManager: mock(() => undefined),
    resumeAudioContext: mock(async () => undefined),
  } satisfies PlaybackActionContext;
  testContexts.push(context);
  return context;
}

beforeEach(async () => {
  await resetPlaybackSessions();
  await resetSettings();
  resetAllPlaybackRuntime();
});

afterEach(async () => {
  // A Node mode left active would play the next file's patches.
  await Promise.all(
    testContexts.splice(0).map((ctx) => getNodePlayback({ ctx }).deactivate())
  );
  await resetPlaybackSessions();
  await resetSettings();
  resetAllPlaybackRuntime();
});

describe("mode lifecycle manager", () => {
  test("Single and Node transitions and pagehide reset never load the DJ workflow", async () => {
    insertPlaybackSession("single");
    insertNodeSession();
    const ctx = createModeLifecycleTestContext();
    const createDjModeLifecycleWorkflow = mock(() => ({
      activate: mock(async () => undefined),
      deactivate: mock(async () => undefined),
    }));
    const loadDjWorkflow = mock(async () => ({
      createDjModeLifecycleWorkflow,
    }));
    const manager = createModeManager({
      commitMode: mock(() => undefined),
      lifecycles: createModeLifecycleRegistry({ ctx, loadDjWorkflow }),
    });

    expect(loadDjWorkflow).not.toHaveBeenCalled();
    await manager.activateInitialMode("single");
    await manager.switchTo("node");
    await manager.switchTo("single");
    createModeLifecycleRequests({ manager }).resetPageLifecycleState(ctx);

    expect(loadDjWorkflow).not.toHaveBeenCalled();
    expect(createDjModeLifecycleWorkflow).not.toHaveBeenCalled();
    expect(manager.getSnapshot()).toMatchObject({
      currentMode: "single",
      phase: "active",
    });
  });

  test.each(["startup", "switch"] as const)(
    "first DJ activation restores decks and mixer through the lazy workflow on %s",
    async (entry) => {
      const radio = {
        id: "station-1",
        name: "Station 1",
        streamUrl: "https://radio.example/station.mp3",
      };
      playbackSessionsCollection.insert({
        activeChannelId: null,
        channels: [
          { ...createDefaultChannel(DECK_A_CHANNEL_ID, "deck-a", 0), radio },
          createDefaultChannel(DECK_B_CHANNEL_ID, "deck-b", 1),
        ],
        crossfadePosition: 0.25,
        headphoneVolume: 0.65,
        id: "dj",
        masterVolume: 0.7,
      });
      insertPlaybackSession("single");
      const ctx: PlaybackActionContext = createModeLifecycleTestContext();
      const createSound = mock(() => undefined);
      Object.assign(ctx.audio, {
        createSound,
        subscribe: mock(() => () => undefined),
        subscribeMeter: mock(() => () => undefined),
      });
      const setHeadphoneVolume = mock((_volume: number) => undefined);
      ctx.getMainOutputRouter = () =>
        ({
          releaseCue: mock(() => undefined),
          setHeadphoneVolume,
          subscribeErrors: mock(() => () => undefined),
          subscribeUnplugged: mock(() => () => undefined),
        }) as unknown as OutputRouting;
      const commitMode = mock(() => undefined);
      const manager = createModeManager({
        commitMode,
        initialMode: entry === "startup" ? null : "single",
        lifecycles: createModeLifecycleRegistry({ ctx }),
      });

      if (entry === "startup") {
        insertSettings("dj");
        await createModeLifecycleRequests({ manager }).synchronizeMode("dj");
        expect(commitMode).not.toHaveBeenCalled();
      } else {
        await manager.switchTo("dj");
        expect(commitMode).toHaveBeenCalledWith("dj");
      }

      expect(createSound).toHaveBeenCalledWith(
        radio,
        expect.any(String),
        "audio-graph"
      );
      expect(ctx.audioEngine.volume.setMasterVolume).toHaveBeenCalledWith(0.7);
      expect(setHeadphoneVolume).toHaveBeenCalledWith(0.65);
      expect(manager.getSnapshot()).toMatchObject({
        currentMode: "dj",
        phase: "active",
        requestedMode: null,
      });
      await manager.switchTo("single");
    }
  );

  test("shares DJ preparation and one workflow per registry without loading on deactivation", async () => {
    const module =
      Promise.withResolvers<typeof import("./dj-mode-lifecycle-workflow")>();
    const workflow = {
      activate: mock(async () => undefined),
      deactivate: mock(async () => undefined),
    };
    const createDjModeLifecycleWorkflow = mock(() => workflow);
    const loadDjWorkflow = mock(() => module.promise);
    const ctx = createModeLifecycleTestContext();
    const fadeOutSound = mock(async () => undefined);
    const registry = createModeLifecycleRegistry({
      ctx,
      fadeOutDurationMs: 120,
      fadeOutSound,
      loadDjWorkflow,
    });
    await registry.dj.deactivate();
    expect(loadDjWorkflow).not.toHaveBeenCalled();
    const first = registry.dj.prepare?.();
    const second = registry.dj.prepare?.();

    expect(loadDjWorkflow).toHaveBeenCalledTimes(1);
    expect(createDjModeLifecycleWorkflow).not.toHaveBeenCalled();
    expect(registry.dj.getPhase()).toBe("inactive");
    module.resolve({ createDjModeLifecycleWorkflow });
    await Promise.all([first, second]);
    await registry.dj.activate();
    await registry.dj.deactivate();

    expect(createDjModeLifecycleWorkflow).toHaveBeenCalledTimes(1);
    expect(createDjModeLifecycleWorkflow).toHaveBeenCalledWith({
      ctx,
      fadeOutDurationMs: 120,
      fadeOutSound,
    });
    expect(workflow.activate).toHaveBeenCalledTimes(1);
    expect(workflow.deactivate).toHaveBeenCalledTimes(1);
    expect(registry.dj.getPhase()).toBe("inactive");

    await createModeLifecycleRegistry({ ctx, loadDjWorkflow }).dj.activate();
    expect(createDjModeLifecycleWorkflow).toHaveBeenCalledTimes(2);
  });

  test("serializes transitions during the DJ load and rolls back a failed activation in order", async () => {
    insertPlaybackSession("single");
    const module =
      Promise.withResolvers<typeof import("./dj-mode-lifecycle-workflow")>();
    const loading = Promise.withResolvers<void>();
    const order: string[] = [];
    const workflow = {
      activate: mock(() => {
        order.push("dj:activate");
        return Promise.reject(new Error("DJ activation interrupted"));
      }),
      deactivate: mock(() => {
        order.push("dj:deactivate");
        return Promise.resolve();
      }),
    };
    const createDjModeLifecycleWorkflow = mock(() => {
      order.push("dj:construct");
      return workflow;
    });
    const loadDjWorkflow = mock(() => {
      loading.resolve();
      return module.promise;
    });
    const lifecycles = createModeLifecycleRegistry({
      ctx: createModeLifecycleTestContext(),
      loadDjWorkflow,
    });
    const { single } = lifecycles;
    lifecycles.single = {
      ...single,
      activate: async () => {
        order.push("single:activate");
        await single.activate();
      },
      deactivate: async () => {
        order.push("single:deactivate");
        await single.deactivate();
      },
    };
    const commitMode = mock(() => undefined);
    const manager = createModeManager({
      commitMode,
      initialMode: "single",
      lifecycles,
    });
    const transition = manager.switchTo("dj");
    await loading.promise;

    expect(manager.getSnapshot()).toMatchObject({
      phase: "activating",
      requestedMode: "dj",
    });
    expect(createDjModeLifecycleWorkflow).not.toHaveBeenCalled();
    await expect(manager.switchTo("node")).rejects.toThrow(
      "Mode transition in progress"
    );
    module.resolve({ createDjModeLifecycleWorkflow });
    await expect(transition).rejects.toThrow("DJ activation interrupted");

    expect(order).toEqual([
      "single:deactivate",
      "dj:construct",
      "dj:activate",
      "dj:deactivate",
      "single:activate",
    ]);
    expect(loadDjWorkflow).toHaveBeenCalledTimes(1);
    expect(createDjModeLifecycleWorkflow).toHaveBeenCalledTimes(1);
    expect(commitMode).not.toHaveBeenCalled();
    expect(manager.getSnapshot()).toMatchObject({
      currentMode: "single",
      error: "Mode could not be changed. Try again.",
      phase: "active",
      requestedMode: null,
    });
  });

  test("a cached DJ import failure leaves playing Single untouched and surfaces recovery once", async () => {
    insertPlaybackSession("single");
    const ctx = createModeLifecycleTestContext();
    const fadeOutSound = mock(async () => undefined);
    const failure = new Error("DJ chunk unavailable");
    // The same URL keeps rejecting, as in browsers that cache failed imports.
    const loadDjWorkflow = mock(() => Promise.reject(failure));
    const lifecycles = createModeLifecycleRegistry({
      ctx,
      fadeOutSound,
      loadDjWorkflow,
    });
    const deactivateSingle = spyOn(lifecycles.single, "deactivate");
    const activateSingle = spyOn(lifecycles.single, "activate");
    const commitMode = mock(() => undefined);
    const manager = createModeManager({
      commitMode,
      initialMode: "single",
      lifecycles,
    });
    const requests = createModeLifecycleRequests({ manager });
    const notice = spyOn(toast, "error").mockReturnValue("dj-mode-load");
    setPlaybackChannelRuntime(SINGLE_ACTIVE_CHANNEL_ID, () => ({
      isPlaying: true,
      soundId: "playing-single",
    }));
    const playing = getPlaybackChannelRuntime(SINGLE_ACTIVE_CHANNEL_ID);
    try {
      await expect(requests.requestMode("dj")).rejects.toThrow();
      await lifecycles.dj.deactivate();
      await expect(requests.requestMode("dj")).rejects.toThrow();

      expect(loadDjWorkflow).toHaveBeenCalledTimes(1);
      expect(deactivateSingle).not.toHaveBeenCalled();
      expect(activateSingle).not.toHaveBeenCalled();
      expect(fadeOutSound).not.toHaveBeenCalled();
      expect(ctx.channels.deactivate).not.toHaveBeenCalled();
      expect(ctx.audio.cleanupSound).not.toHaveBeenCalled();
      expect(getPlaybackChannelRuntime(SINGLE_ACTIVE_CHANNEL_ID)).toEqual(
        playing
      );
      expect(lifecycles.dj.getPhase()).toBe("inactive");
      expect(commitMode).not.toHaveBeenCalled();
      expect(manager.getSnapshot()).toMatchObject({
        currentMode: "single",
        error: expect.stringContaining("DJ"),
        phase: "active",
        requestedMode: null,
      });
      expect(notice).toHaveBeenCalledTimes(1);
      expect(notice).toHaveBeenCalledWith(
        "Couldn't load DJ mode",
        expect.objectContaining({
          action: expect.objectContaining({
            label: "Reload",
            onClick: expect.any(Function),
          }),
          description: expect.stringContaining("Reloading stops playback"),
          duration: Number.POSITIVE_INFINITY,
        })
      );
      await requests.requestMode("single");
      expect(manager.getSnapshot().currentMode).toBe("single");
    } finally {
      notice.mockRestore();
      deactivateSingle.mockRestore();
      activateSingle.mockRestore();
    }
  });

  test("a pending then failed DJ preparation leaves the previous Node mode active", async () => {
    insertPlaybackSession("single");
    const module =
      Promise.withResolvers<typeof import("./dj-mode-lifecycle-workflow")>();
    const lifecycles = createModeLifecycleRegistry({
      ctx: createModeLifecycleTestContext(),
      loadDjWorkflow: () => module.promise,
    });
    const activate = mock(async () => undefined);
    const deactivate = mock(async () => undefined);
    lifecycles.node = { activate, deactivate, getPhase: () => "active" };
    const manager = createModeManager({ initialMode: "node", lifecycles });
    const transition = manager.switchTo("dj");
    expect(deactivate).not.toHaveBeenCalled();
    await expect(manager.switchTo("single")).rejects.toThrow(
      "Mode transition in progress"
    );
    await lifecycles.dj.deactivate();
    module.reject(new TypeError("Failed to fetch dynamically imported module"));
    await expect(transition).rejects.toThrow("DJ mode could not load");
    expect(deactivate).not.toHaveBeenCalled();
    expect(activate).not.toHaveBeenCalled();
    expect(lifecycles.dj.getPhase()).toBe("inactive");
    expect(manager.getSnapshot()).toMatchObject({
      currentMode: "node",
      phase: "active",
      requestedMode: null,
    });
    await manager.switchTo("single");
    expect(deactivate).toHaveBeenCalledTimes(1);
    expect(manager.getSnapshot().currentMode).toBe("single");
  });

  test("startup DJ import failures stay inactive and are reported only once across request paths", async () => {
    insertPlaybackSession("dj");
    const loadDjWorkflow = mock(() =>
      Promise.reject(new Error("Missing deployment chunk"))
    );
    const lifecycles = createModeLifecycleRegistry({
      ctx: createModeLifecycleTestContext(),
      loadDjWorkflow,
    });
    const manager = createModeManager({ lifecycles });
    const requests = createModeLifecycleRequests({ manager });
    const notice = spyOn(toast, "error").mockReturnValue("dj-mode-load");
    try {
      await expect(requests.synchronizeMode("dj")).rejects.toThrow(
        "DJ mode could not load"
      );
      await lifecycles.dj.deactivate();
      await expect(requests.requestMode("dj")).rejects.toThrow(
        "DJ mode could not load"
      );
      expect(manager.getSnapshot()).toMatchObject({
        currentMode: null,
        phase: "inactive",
        requestedMode: null,
      });
      expect(lifecycles.dj.getPhase()).toBe("inactive");
      expect(loadDjWorkflow).toHaveBeenCalledTimes(1);
      expect(notice).toHaveBeenCalledTimes(1);
    } finally {
      notice.mockRestore();
    }
  });

  test("deactivating DJ before any activation never imports its workflow", async () => {
    const loadDjWorkflow = mock(() => Promise.reject(new Error("Not loaded")));
    const registry = createModeLifecycleRegistry({
      ctx: createModeLifecycleTestContext(),
      loadDjWorkflow,
    });
    await registry.dj.deactivate();
    expect(loadDjWorkflow).not.toHaveBeenCalled();
    expect(registry.dj.getPhase()).toBe("inactive");
  });

  test("routes startup mode activation through the lifecycle boundary", async () => {
    insertPlaybackSession("node");
    const activateInitialMode = mock(async (_mode: string) => undefined);
    const switchTo = mock(async (_mode: string) => undefined);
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
      whenSettled: mock(async () => undefined),
    };

    await createModeLifecycleRequests({ manager }).synchronizeMode("node");

    expect(activateInitialMode).toHaveBeenCalledWith("node");
    expect(switchTo).not.toHaveBeenCalled();
  });

  test("switching to node activates its lanes and commits the mode", async () => {
    insertPlaybackSession("single");
    insertNodeSession();
    const context = createModeLifecycleTestContext();
    const commitMode = mock((_mode: PlaybackSessionId) => undefined);
    const manager = createModeManager({
      commitMode,
      initialMode: "single",
      lifecycles: createModeLifecycleRegistry({ ctx: context }),
    });

    await manager.switchTo("node");

    expect(context.channels.activate).toHaveBeenCalledWith(
      "node",
      "n:station-1",
      expect.objectContaining({ id: "station-1" }),
      { ownsEffects: true, soundId: "node:n:station-1", sourceKind: "station" }
    );
    expect(context.audio.playSound).not.toHaveBeenCalled();
    expect(commitMode).toHaveBeenCalledWith("node");
    expect(manager.getSnapshot()).toMatchObject({
      currentMode: "node",
      phase: "active",
    });
  });

  test("a thrown node activation rolls back to the previous mode", async () => {
    insertPlaybackSession("single");
    insertNodeSession();
    const context = createModeLifecycleTestContext();
    context.channels.activate = mock((_sessionId, channelId) => {
      setPlaybackChannelRuntime(channelId, () => ({
        isLoading: true,
        soundId: "node:n:station-1",
      }));
      throw new Error("node activation failed midway");
    });
    const commitMode = mock((_mode: PlaybackSessionId) => undefined);
    const manager = createModeManager({
      commitMode,
      initialMode: "single",
      lifecycles: createModeLifecycleRegistry({ ctx: context }),
    });

    await expect(manager.switchTo("node")).rejects.toThrow(
      "node activation failed midway"
    );

    expect(commitMode).not.toHaveBeenCalled();
    expect(context.channels.deactivate).toHaveBeenCalledWith("n:station-1");
    expect(getPlaybackChannelRuntime("n:station-1").soundId).toBeNull();
    expect(manager.getSnapshot()).toMatchObject({
      currentMode: "single",
      phase: "active",
      requestedMode: null,
    });
  });

  test("a node session that is not ready rolls back without committing", async () => {
    insertPlaybackSession("single");
    const commitMode = mock((_mode: PlaybackSessionId) => undefined);
    const manager = createModeManager({
      commitMode,
      initialMode: "single",
      lifecycles: createModeLifecycleRegistry({
        ctx: createModeLifecycleTestContext(),
      }),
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

  test("switching out of node leaves no n:* sound behind", async () => {
    insertPlaybackSession("single");
    insertNodeSession();
    const context = createModeLifecycleTestContext();
    const liveSoundIds = new Set<string>();
    context.channels.activate = mock(
      (_sessionId, channelId, _radio, optionsOrSoundId) => {
        const id = getActivatedSoundId(channelId, optionsOrSoundId);
        liveSoundIds.add(id);
        setPlaybackChannelRuntime(channelId, () => ({ soundId: id }));
        return id;
      }
    );
    context.audio.hasSound = mock((soundId: string) =>
      liveSoundIds.has(soundId)
    );
    context.audio.cleanupSound = mock((soundId: string) => {
      liveSoundIds.delete(soundId);
    });
    const fadeOut = mock((_soundId: string, _durationMs: number) =>
      Promise.resolve()
    );
    const manager = createModeManager({
      commitMode: mock(() => undefined),
      lifecycles: createModeLifecycleRegistry({
        ctx: context,
        fadeOutSound: fadeOut,
      }),
    });
    await manager.activateInitialMode("node");
    setPlaybackChannelRuntime("n:station-1", () => ({ isPlaying: true }));

    await manager.switchTo("single");

    expect(fadeOut).toHaveBeenCalledWith("node:n:station-1", 150, true);
    expect([...liveSoundIds].filter((id) => id.startsWith("node:"))).toEqual(
      []
    );
    expect(getPlaybackChannelRuntime("n:station-1")).toMatchObject({
      isPlaying: false,
      soundId: null,
    });
    expect(manager.getSnapshot()).toMatchObject({
      currentMode: "single",
      phase: "active",
    });
  });

  test("coalesces duplicate startup synchronization for the same mode", async () => {
    insertPlaybackSession("node");
    const releaseActivation = Promise.withResolvers<void>();
    const activateNode = mock(async () => {
      await releaseActivation.promise;
    });
    const manager = createModeManager({
      lifecycles: {
        dj: {
          activate: mock(async () => undefined),
          deactivate: mock(async () => undefined),
          getPhase: () => "inactive",
        },
        node: {
          activate: activateNode,
          deactivate: mock(async () => undefined),
          getPhase: () => "inactive",
        },
        single: {
          activate: mock(async () => undefined),
          deactivate: mock(async () => undefined),
          getPhase: () => "inactive",
        },
      },
    });
    const requests = createModeLifecycleRequests({ manager });

    const firstSynchronization = requests.synchronizeMode("node");
    await Promise.resolve();
    await Promise.resolve();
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
    const activateInitialMode = mock(async (_mode: string) => undefined);
    const switchTo = mock(async (_mode: string) => undefined);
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
      whenSettled: mock(async () => undefined),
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
    const activateInitialMode = mock(async (_mode: string) => undefined);
    const switchTo = mock(async (_mode: string) => undefined);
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
      whenSettled: mock(async () => undefined),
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
      commitMode: mock((mode) => {
        committedModes.push(mode);
      }),
      initialMode: "single",
      lifecycles: {
        dj: {
          activate: mock(async () => undefined),
          deactivate: mock(async () => undefined),
          getPhase: () => "inactive",
        },
        node: {
          activate: mock(async () => {
            await releaseActivation.promise;
          }),
          deactivate: mock(async () => undefined),
          getPhase: () => "inactive",
        },
        single: {
          activate: mock(async () => undefined),
          deactivate: mock(async () => undefined),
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
    const lifecycle = (): ModeLifecycle => ({
      activate: mock(async () => undefined),
      deactivate: mock(async () => undefined),
      getPhase: () => "inactive",
    });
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
    const singleActivate = mock(async () => undefined);
    const manager = createModeManager({
      commitMode,
      initialMode: "single",
      lifecycles: {
        dj: {
          activate: mock(async () => undefined),
          deactivate: mock(async () => undefined),
          getPhase: () => "inactive",
        },
        node: {
          activate: mock(() => Promise.reject(new Error("activation failed"))),
          deactivate: mock(async () => undefined),
          getPhase: () => "inactive",
        },
        single: {
          activate: singleActivate,
          deactivate: mock(async () => undefined),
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
    const singleActivate = mock(async () => undefined);
    const nodeDeactivate = mock(async () => undefined);
    const commitMode = mock(() => {
      throw new Error("settings commit failed");
    });
    const manager = createModeManager({
      commitMode,
      initialMode: "single",
      lifecycles: {
        dj: {
          activate: mock(async () => undefined),
          deactivate: mock(async () => undefined),
          getPhase: () => "inactive",
        },
        node: {
          activate: mock(async () => undefined),
          deactivate: nodeDeactivate,
          getPhase: () => "inactive",
        },
        single: {
          activate: singleActivate,
          deactivate: mock(async () => undefined),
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
    const singleActivate = mock(async () => undefined);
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
          activate: mock(async () => undefined),
          deactivate: mock(async () => undefined),
          getPhase: () => "inactive",
        },
        node: {
          activate: mock(async () => undefined),
          deactivate: nodeDeactivate,
          getPhase: () => "inactive",
        },
        single: {
          activate: singleActivate,
          deactivate: mock(async () => undefined),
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
          activate: mock(async () => undefined),
          deactivate: mock(async () => undefined),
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
          deactivate: mock(async () => undefined),
          getPhase: () => "inactive",
        },
        single: {
          activate: mock(async () => undefined),
          deactivate: mock(async () => undefined),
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

  test("switching out of DJ mode cleans up deck audio through lifecycle boundaries", async () => {
    await playbackSessionsCollection.stateWhenReady();
    playbackSessionsCollection.insert({
      activeChannelId: null,
      channels: [
        createDefaultChannel(DECK_A_CHANNEL_ID, "deck-a", 0),
        createDefaultChannel(DECK_B_CHANNEL_ID, "deck-b", 1),
      ],
      crossfadePosition: 0.5,
      headphoneVolume: 1,
      id: "dj",
      masterVolume: 0.5,
    });
    insertPlaybackSession("single");
    const context: PlaybackActionContext = createModeLifecycleTestContext();
    context.getMainOutputRouter = () =>
      ({
        releaseCue: mock(() => undefined),
        setHeadphoneVolume: mock(() => undefined),
        subscribeErrors: mock(() => () => undefined),
        subscribeUnplugged: mock(() => () => undefined),
      }) as unknown as OutputRouting;
    const fadeOut = mock((_soundId: string, _durationMs: number) =>
      Promise.resolve()
    );
    const manager = createModeManager({
      commitMode: mock(() => undefined),
      lifecycles: createModeLifecycleRegistry({
        ctx: context,
        fadeOutDurationMs: 120,
        fadeOutSound: fadeOut,
      }),
    });

    await manager.activateInitialMode("dj");
    setPlaybackChannelRuntime(DECK_A_CHANNEL_ID, () => ({
      isPlaying: true,
      soundId: "left_station-1",
    }));
    setPlaybackChannelRuntime(DECK_B_CHANNEL_ID, () => ({
      isPlaying: true,
      soundId: "right_station-2",
    }));

    await manager.switchTo("single");

    expect(fadeOut).toHaveBeenCalledWith("left_station-1", 120, true);
    expect(fadeOut).toHaveBeenCalledWith("right_station-2", 120, true);
    expect(getPlaybackChannelRuntime(DECK_A_CHANNEL_ID).soundId).toBeNull();
    expect(getPlaybackChannelRuntime(DECK_B_CHANNEL_ID).soundId).toBeNull();
    expect(manager.getSnapshot()).toMatchObject({
      currentMode: "single",
      phase: "active",
    });
  });

  test("switching modes cleans orphaned sounds owned by the deactivated mode", async () => {
    await playbackSessionsCollection.stateWhenReady();
    playbackSessionsCollection.insert({
      activeChannelId: "single-a",
      channels: [
        createDefaultChannel("single-a", "single-primary", 0),
        createDefaultChannel("single-b", "single-secondary", 1),
      ],
      crossfadePosition: 0.5,
      headphoneVolume: 1,
      id: "single",
      masterVolume: 0.5,
    });
    insertPlaybackSession("node");
    setPlaybackChannelRuntime("single-a", () => ({
      error: {
        code: "STREAM_ABORTED",
        id: "stale-error",
        message: "stale",
        timestamp: 1,
      },
      isBuffering: true,
      isLoading: true,
      isPlaying: true,
      soundId: "single:orphan",
    }));
    const context = createModeLifecycleTestContext();
    const liveSoundIds = new Set(["single:orphan"]);
    context.audio.hasSound = mock((soundId: string) =>
      liveSoundIds.has(soundId)
    );
    context.audio.cleanupSound = mock((soundId: string) => {
      liveSoundIds.delete(soundId);
    });
    const manager = createModeManager({
      commitMode: mock(() => undefined),
      initialMode: "single",
      lifecycles: createModeLifecycleRegistry({ ctx: context }),
    });

    await manager.switchTo("node");

    expect(context.audio.cleanupSound).toHaveBeenCalledWith("single:orphan");
    expect(getPlaybackChannelRuntime("single-a")).toMatchObject({
      error: null,
      isBuffering: false,
      isLoading: false,
      isPlaying: false,
      soundId: null,
    });
  });

  test("switch cleanup preserves sounds that belong to the newly active mode", async () => {
    await playbackSessionsCollection.stateWhenReady();
    playbackSessionsCollection.insert({
      activeChannelId: "single-a",
      channels: [
        createDefaultChannel("single-a", "single-primary", 0),
        createDefaultChannel("single-b", "single-secondary", 1),
      ],
      crossfadePosition: 0.5,
      headphoneVolume: 1,
      id: "single",
      masterVolume: 0.5,
    });
    insertNodeSession();
    setPlaybackChannelRuntime("single-a", () => ({
      isPlaying: true,
      soundId: "single:orphan",
    }));
    setPlaybackChannelRuntime("n:station-1", () => ({
      isPlaying: true,
      soundId: "node:kept",
    }));
    const context = createModeLifecycleTestContext();
    const liveSoundIds = new Set(["single:orphan", "node:kept"]);
    context.audio.hasSound = mock((soundId: string) =>
      liveSoundIds.has(soundId)
    );
    context.audio.cleanupSound = mock((soundId: string) => {
      liveSoundIds.delete(soundId);
    });
    const manager = createModeManager({
      commitMode: mock(() => undefined),
      initialMode: "single",
      lifecycles: createModeLifecycleRegistry({ ctx: context }),
    });

    await manager.switchTo("node");

    expect(context.audio.cleanupSound).toHaveBeenCalledWith("single:orphan");
    expect(context.audio.cleanupSound).not.toHaveBeenCalledWith("node:kept");
    expect(getPlaybackChannelRuntime("n:station-1").soundId).toBe("node:kept");
  });

  test("cleans partially activated mode runtime before rolling back", async () => {
    await playbackSessionsCollection.stateWhenReady();
    playbackSessionsCollection.insert({
      activeChannelId: "single-a",
      channels: [createDefaultChannel("single-a", "single-primary", 0)],
      crossfadePosition: 0.5,
      headphoneVolume: 1,
      id: "single",
      masterVolume: 0.5,
    });
    insertNodeSession();
    const context = createModeLifecycleTestContext();
    context.channels.activate = mock((_sessionId, channelId) => {
      setPlaybackChannelRuntime(channelId, () => ({
        error: {
          code: "STREAM_ABORTED",
          id: "partial-error",
          message: "stale",
          timestamp: 1,
        },
        isBuffering: true,
        isLoading: true,
        isPlaying: true,
        soundId: "node:partial",
      }));
      throw new Error("activation failed midway");
    });
    const manager = createModeManager({
      commitMode: mock(() => undefined),
      initialMode: "single",
      lifecycles: createModeLifecycleRegistry({ ctx: context }),
    });

    await expect(manager.switchTo("node")).rejects.toThrow(
      "activation failed midway"
    );

    expect(context.channels.deactivate).toHaveBeenCalledWith("n:station-1");
    expect(getPlaybackChannelRuntime("n:station-1")).toMatchObject({
      error: null,
      isBuffering: false,
      isLoading: false,
      isPlaying: false,
      soundId: null,
    });
    expect(manager.getSnapshot()).toMatchObject({
      currentMode: "single",
      phase: "active",
    });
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
          activate: mock(async () => undefined),
          deactivate: mock(async () => undefined),
          getPhase: () => "inactive",
        },
        node: {
          activate: mock(async () => undefined),
          deactivate: mock(async () => undefined),
          getPhase: () => "inactive",
        },
        single: {
          activate: activateSingle,
          deactivate: mock(async () => undefined),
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

  test("resets page lifecycle audio state through the mode lifecycle boundary", () => {
    const context = createModeLifecycleTestContext();
    context.lifecycle.mainOutputSettingsApplied = true;

    resetPlaybackLifecycleState(context);

    expect(context.channels.deactivateAll).toHaveBeenCalledTimes(1);
    expect(context.resetAudioManager).toHaveBeenCalledTimes(1);
    expect(context.lifecycle.mainOutputSettingsApplied as boolean).toBe(false);
  });
});
