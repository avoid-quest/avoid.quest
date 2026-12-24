import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  mock,
  test,
} from "bun:test";

import { MonitoringChannelsFullError } from "@avoid.quest/media/opendaw";
import type {
  EffectsGraphRuntime,
  EffectWriteResult,
  OfficialSoundSettings,
} from "@avoid.quest/media/opendaw";

import type {
  DesiredEffectsState,
  EffectsRuntimeOutcome,
} from "../../channel-effects.js";
import { createDefaultEffectConfig } from "../dsp/effects/registry.js";
import type { EffectConfig } from "../dsp/effects/types.js";
import type { WorkletManager } from "../playback/index.js";
import type { SoundInstance } from "./audio-manager-types.js";
import type { AudioManager } from "./audio-manager.js";
import { EffectsController } from "./effects-controller.js";

class TestAudioParam {
  value = 0;

  cancelAndHoldAtTime(_time: number): void {
    // Test ramps settle synchronously.
  }
  cancelScheduledValues(_time: number): void {
    // Test ramps settle synchronously.
  }
  linearRampToValueAtTime(value: number, _time: number): void {
    this.value = value;
  }
  setValueAtTime(value: number, _time: number): void {
    this.value = value;
  }
}

class TestAudioNode {
  readonly connections = new Set<TestAudioNode>();
  readonly context: TestAudioContext;

  constructor(context: TestAudioContext) {
    this.context = context;
  }

  connect(destination: TestAudioNode): TestAudioNode {
    this.connections.add(destination);
    return destination;
  }

  disconnect(destination?: TestAudioNode): void {
    if (destination) {
      this.connections.delete(destination);
      return;
    }
    this.connections.clear();
  }
}

class TestGainNode extends TestAudioNode {
  readonly gain = new TestAudioParam();
}

class TestConstantSourceNode extends TestAudioNode {
  readonly offset = new TestAudioParam();
  private readonly endedListeners: (() => void)[] = [];

  addEventListener(_type: "ended", listener: () => void): void {
    this.endedListeners.push(listener);
  }

  /** Fires the `ended` listeners once, as `{ once: true }` would. */
  end(): void {
    for (const listener of this.endedListeners.splice(0)) {
      listener();
    }
  }

  start(): void {
    // Test sources start synchronously.
  }

  stop(): void {
    this.end();
  }
}

class TestAudioContext {
  currentTime = 0;
  readonly destination = new TestAudioNode(this);

  createConstantSource(): ConstantSourceNode {
    return new TestConstantSourceNode(this) as unknown as ConstantSourceNode;
  }

  createGain(): GainNode {
    return new TestGainNode(this) as unknown as GainNode;
  }
}

function createManager(context: TestAudioContext) {
  return {
    addEffect: mock(() => undefined),
    cleanup: mock(() => undefined),
    createStreamSource: mock(() => undefined),
    init: mock(() => Promise.resolve()),
    node: new TestAudioNode(context) as unknown as AudioWorkletNode,
    on: mock(() => undefined),
    outputNode: new TestAudioNode(context) as unknown as GainNode,
    pauseSource: mock(() => undefined),
    removeEffect: mock(() => undefined),
    reorderEffects: mock(() => undefined),
    resumeSource: mock(() => undefined),
    setEffectsDryWet: mock(() => undefined),
    setTempo: mock(() => undefined),
    startSource: mock(() => undefined),
    stopSource: mock(() => undefined),
    updateEffect: mock(() => undefined),
  } as unknown as WorkletManager;
}

function sound(soundId: string, filter: TestAudioNode): SoundInstance {
  return {
    nodes: { filter },
    sourceId: soundId,
  } as unknown as SoundInstance;
}

function createRuntime() {
  const performanceSnapshot = {
    backend: "official" as const,
    monitoringChannelCount: 2,
    soundCount: 1,
    workletCount: 1 as const,
  };
  return {
    cleanup: mock(() => undefined),
    connectSidechainSource: mock(
      (
        _soundId: string,
        _source: AudioNode,
        _generation?: number,
        _inputChannels?: 1 | 2
      ) => Promise.resolve(true)
    ),
    connectSound: mock(
      (
        _soundId: string,
        _source: AudioNode,
        _destination: AudioNode,
        _generation?: number,
        _inputChannels?: 1 | 2,
        _settings?: OfficialSoundSettings
      ) => Promise.resolve(true)
    ),
    deleteSound: mock((_soundId: string) => undefined),
    disconnectSound: mock(() => undefined),
    getPerformanceSnapshot: mock(() => performanceSnapshot),
    syncEffects: mock(
      (
        _soundId: string,
        _effects: readonly import("../dsp/effects/types.js").EffectConfig[]
      ) => undefined
    ),
    writeEffect: mock(
      (
        _soundId: string,
        _effectId: string,
        _config: import("../dsp/effects/types.js").EffectConfig
      ) => "applied" as const
    ),
  } satisfies EffectsGraphRuntime;
}

function desiredEffects(
  tree: DesiredEffectsState["tree"],
  overrides: Partial<Omit<DesiredEffectsState, "tree">> = {}
): DesiredEffectsState {
  return {
    dryWet: 1,
    sidechainSoundId: null,
    tempo: 120,
    tree,
    ...overrides,
  };
}

function stereoReverb(id: string): EffectConfig {
  return {
    ...createDefaultEffectConfig("plateReverb", `reverb-${id}`, 0),
    enabled: true,
  } as EffectConfig;
}

function keyedCompressor(id: string, key: string): EffectConfig {
  return {
    ...createDefaultEffectConfig("compressor", `comp-${id}`, 0),
    enabled: true,
    sidechain: { channelId: key },
  } as EffectConfig;
}

/**
 * Inserts on one controller over a runtime that takes openDAW's channels
 * as the real one does: each registration lands in turn, taking its
 * input's channels unless that passes eight, what its id held counting as
 * its own, or nothing once a newer one for its id began; a delete gives
 * them back, and crossfades end after what the switch started. Each insert openDAW was too full for reconciles again on
 * its own serial driver once channels come free, as a Node lane's does.
 */
function createCapacityHarness(ids: string[]) {
  const context = new TestAudioContext();
  /** Registrations and crossfade ends, waiting for `settle`. */
  const registrations: (() => void)[] = [];
  const fades: (() => void)[] = [];
  context.createConstantSource = () => {
    const node = new TestConstantSourceNode(context);
    node.stop = () => {
      fades.push(() => node.end());
    };
    return node as unknown as ConstantSourceNode;
  };
  const filter = new TestAudioNode(context) as unknown as AudioNode;
  const runtime = createRuntime();
  const held = new Map<string, number>();
  const generations = new Map<string, number>();
  const used = () => [...held.values()].reduce((sum, count) => sum + count, 0);
  let peak = 0;
  const take = async (id: string, generation = 0, channels: 1 | 2 = 2) => {
    if (generation < (generations.get(id) ?? 0)) {
      return false;
    }
    generations.set(id, generation);
    await new Promise<void>((resolve) => registrations.push(resolve));
    if (generations.get(id) !== generation) {
      return false;
    }
    if (used() - (held.get(id) ?? 0) + channels > 8) {
      throw new MonitoringChannelsFullError({
        message: "openDAW monitoring supports at most 8 input channels",
      });
    }
    held.set(id, channels);
    peak = Math.max(peak, used());
    return true;
  };
  runtime.connectSound.mockImplementation((id, _source, _out, gen, channels) =>
    take(id, gen, channels)
  );
  runtime.connectSidechainSource.mockImplementation(
    (id, _source, gen, channels) => take(id, gen, channels)
  );
  runtime.deleteSound.mockImplementation((id, generation = 0) => {
    const current = generations.get(id) ?? 0;
    if (generation >= current) {
      generations.set(id, Math.max(generation, current + 1));
      held.delete(id);
    }
  });
  const controller = new EffectsController({
    createOfficialRuntime: () => runtime,
    createWorkletManager: () => createManager(context),
    notifyListeners: () => undefined,
    sounds: new Map(ids.map((id) => [id, sound(id, filter as never)])),
    workletProcessorUrl: () => "/worklet.js",
  });
  const desired = new Map<string, DesiredEffectsState>();
  const drivers = new Map<string, Promise<unknown>>();
  let signals = 0;
  controller.subscribeCapacityFreed(() => {
    signals += 1;
    for (const [id, wanted] of desired) {
      if (controller.getRuntimeOutcome(id).fallback === "capacity") {
        drivers.set(
          id,
          (drivers.get(id) ?? Promise.resolve()).then(() =>
            controller.reconcile(id, wanted)
          )
        );
      }
    }
  });
  const reconcile = (id: string, tree: EffectConfig[]) => {
    desired.set(id, desiredEffects(tree));
    return controller.reconcile(id, desiredEffects(tree));
  };
  return {
    async connect(id: string, tree: EffectConfig[]) {
      await reconcile(id, tree);
      const connecting = controller.connectGraph(id, filter, this.node());
      await this.settle();
      await connecting;
    },
    controller,
    held,
    node: () => new TestAudioNode(context) as unknown as AudioNode,
    /** The most channels openDAW held at once. */
    get peak() {
      return peak;
    },
    reconcile,
    runtime,
    /**
     * Lands each registration, then ends each crossfade, one at a time
     * once all that came before has run, until nothing waits.
     */
    async settle() {
      // oxlint-disable-next-line avoid/no-polling-loop-in-tests -- drains mocked openDAW registration and fade queues one macrotask at a time
      for (;;) {
        // biome-ignore lint/performance/noAwaitInLoops: each step lands after the last has run
        await new Promise((resolve) => setTimeout(resolve, 0));
        const next = registrations.shift() ?? fades.shift();
        if (!next) {
          return;
        }
        next();
      }
    },
    get signals() {
      return signals;
    },
    used,
  };
}

let originalCrossOriginIsolated: PropertyDescriptor | undefined;

beforeEach(() => {
  originalCrossOriginIsolated = Object.getOwnPropertyDescriptor(
    globalThis,
    "crossOriginIsolated"
  );
  Object.defineProperty(globalThis, "crossOriginIsolated", {
    configurable: true,
    value: true,
  });
});

afterEach(() => {
  if (originalCrossOriginIsolated) {
    Object.defineProperty(
      globalThis,
      "crossOriginIsolated",
      originalCrossOriginIsolated
    );
    return;
  }
  Reflect.deleteProperty(globalThis, "crossOriginIsolated");
});

/** openDAW's Delay takes no key, so Radio's own engine plays one that has it. */
const compatibilityOnly = () => ({
  ...createDefaultEffectConfig("delay", "keyed", 0),
  enabled: true,
  sidechain: { channelId: "key" },
});

describe("EffectsController", () => {
  test("a shared graph unit's insert runs without creating a playback sound", async () => {
    const context = new TestAudioContext();
    const runtime = createRuntime();
    const sounds = new Map<string, SoundInstance>();
    const controller = new EffectsController({
      createOfficialRuntime: () => runtime,
      notifyListeners: () => undefined,
      sounds,
      workletProcessorUrl: () => "/worklet.js",
    });
    const input = new TestAudioNode(context) as unknown as AudioNode;
    const output = new TestAudioNode(context) as unknown as AudioNode;
    const effect = {
      ...createDefaultEffectConfig("compressor", "fx", 0),
      enabled: true,
    };

    const outcome = await controller.attachInsert(
      "unit",
      input,
      output,
      desiredEffects([effect])
    );

    expect(sounds.size).toBe(0);
    expect(outcome.backend).toBe("official");
    expect(runtime.connectSound.mock.calls[0]?.[0]).toBe("unit");
    expect(runtime.connectSound.mock.calls[0]?.[5]?.effects).toEqual([effect]);
    // It reconciles like a sound's effects, until it is detached.
    const edited = { ...effect, threshold: -30 };
    expect(
      (await controller.reconcile("unit", desiredEffects([edited]))).status
    ).toBe("ready");
    controller.detachInsert("unit");
    expect(runtime.deleteSound).toHaveBeenCalled();
    expect(
      (await controller.reconcile("unit", desiredEffects([effect]))).status
    ).toBe("failed");
  });

  test("the compatibility engine keys only the effects on its one key", async () => {
    Object.defineProperty(globalThis, "crossOriginIsolated", {
      configurable: true,
      value: false,
    });
    const context = new TestAudioContext();
    const manager = createManager(context);
    const controller = new EffectsController({
      createOfficialRuntime: () => createRuntime(),
      createWorkletManager: () => manager,
      notifyListeners: () => undefined,
      sounds: new Map(),
      workletProcessorUrl: () => "/worklet.js",
    });
    const keyed = (id: string, key: string, order: number) => ({
      ...createDefaultEffectConfig("compressor", id, order),
      enabled: true,
      sidechain: { channelId: key },
    });
    await controller.attachInsert(
      "unit",
      new TestAudioNode(context) as unknown as AudioNode,
      new TestAudioNode(context) as unknown as AudioNode,
      desiredEffects([
        keyed("first", "node-key:first", 0),
        keyed("same", "node-key:first", 1),
        keyed("other", "node-key:other", 2),
      ])
    );

    const added = manager.addEffect as unknown as ReturnType<
      typeof mock<
        (
          soundId: string,
          effectId: string,
          type: string,
          config: { sidechainEnabled?: number }
        ) => void
      >
    >;
    expect(
      added.mock.calls.map(([, id, , config]) => [id, config.sidechainEnabled])
    ).toEqual([
      ["first", 1],
      ["same", 1],
      ["other", 0],
    ]);
  });

  test("a compatibility runtime error on an insert fails its outcome", async () => {
    Object.defineProperty(globalThis, "crossOriginIsolated", {
      configurable: true,
      value: false,
    });
    const context = new TestAudioContext();
    const manager = createManager(context);
    const handlers = new Map<string, (payload: unknown) => void>();
    Object.assign(manager, {
      on: (event: string, handler: (payload: unknown) => void) => {
        handlers.set(event, handler);
      },
    });
    const controller = new EffectsController({
      createOfficialRuntime: () => createRuntime(),
      createWorkletManager: () => manager,
      notifyListeners: () => undefined,
      sounds: new Map(),
      workletProcessorUrl: () => "/worklet.js",
    });
    const outcomes: EffectsRuntimeOutcome[] = [];
    controller.subscribeRuntimeOutcome("unit", (outcome) => {
      outcomes.push(outcome);
    });
    const effect = {
      ...createDefaultEffectConfig("compressor", "fx", 0),
      enabled: true,
    };
    const attached = await controller.attachInsert(
      "unit",
      new TestAudioNode(context) as unknown as AudioNode,
      new TestAudioNode(context) as unknown as AudioNode,
      desiredEffects([effect])
    );
    expect(attached.backend).toBe("compatibility");

    handlers.get("sourceError")?.({
      code: "EFFECT_INIT_FAILED",
      effectId: "fx",
      error: "Could not start",
      id: "err-1",
      sourceId: "unit",
      timestamp: 1,
    });

    expect(outcomes.at(-1)).toMatchObject({
      backend: "compatibility",
      error: new Error("[fx] Could not start"),
      status: "failed",
    });
    expect(controller.getRuntimeOutcome("unit").status).toBe("failed");
  });

  test("an insert detached before its runtime settles leaves nothing connected", async () => {
    const context = new TestAudioContext();
    const runtime = createRuntime();
    const connected = Promise.withResolvers<boolean>();
    runtime.connectSound.mockImplementation(() => connected.promise);
    const controller = new EffectsController({
      createOfficialRuntime: () => runtime,
      notifyListeners: () => undefined,
      sounds: new Map(),
      workletProcessorUrl: () => "/worklet.js",
    });
    const input = new TestAudioNode(context);
    const output = new TestAudioNode(context);
    const effect = {
      ...createDefaultEffectConfig("compressor", "fx", 0),
      enabled: true,
    };

    const pending = controller.attachInsert(
      "removed",
      input as unknown as AudioNode,
      output as unknown as AudioNode,
      desiredEffects([effect])
    );
    controller.detachInsert("removed");
    connected.resolve(true);
    await pending;

    expect(input.connections.size).toBe(0);
    expect(runtime.deleteSound).toHaveBeenCalled();
    expect(controller.getRuntimeOutcome("removed").status).toBe("inactive");
  });

  test("a key official effects name registers with openDAW while they need it", async () => {
    const context = new TestAudioContext();
    const runtime = createRuntime();
    const controller = new EffectsController({
      createOfficialRuntime: () => runtime,
      notifyListeners: () => undefined,
      sounds: new Map(),
      workletProcessorUrl: () => "/worklet.js",
    });
    const key = new TestAudioNode(context) as unknown as AudioNode;
    const keyed = {
      ...createDefaultEffectConfig("compressor", "comp", 0),
      enabled: true,
      sidechain: { channelId: "node-key:comp" },
    };
    controller.connectKey("node-key:comp", key);
    await controller.attachInsert(
      "unit",
      new TestAudioNode(context) as unknown as AudioNode,
      new TestAudioNode(context) as unknown as AudioNode,
      desiredEffects([keyed], { sidechainSoundId: "node-key:comp" })
    );

    expect(runtime.connectSidechainSource).toHaveBeenCalledWith(
      "node-key:comp",
      key,
      expect.any(Number),
      2
    );
    // Unkeyed, it is no longer needed and goes.
    const { sidechain: _, ...unkeyed } = keyed;
    await controller.reconcile("unit", desiredEffects([unkeyed]));
    const deleted = runtime.deleteSound.mock.calls as unknown as [string][];
    expect(deleted.map(([id]) => id)).toContain("node-key:comp");
    controller.releaseKey("node-key:comp");
  });

  test("an insert a key sends to its fallback reports the fallback", async () => {
    const context = new TestAudioContext();
    // Backend switches settle later, as a real ramp's end does.
    context.createConstantSource = () => {
      const source = new TestConstantSourceNode(context);
      source.stop = () => undefined;
      return source as unknown as ConstantSourceNode;
    };
    const runtime = createRuntime();
    const controller = new EffectsController({
      createOfficialRuntime: () => runtime,
      createWorkletManager: () => createManager(context),
      notifyListeners: () => undefined,
      sounds: new Map(),
      workletProcessorUrl: () => "/worklet.js",
    });
    const outcomes: EffectsRuntimeOutcome[] = [];
    controller.subscribeRuntimeOutcome("unit", (outcome) => {
      outcomes.push(outcome);
    });
    await controller.attachInsert(
      "unit",
      new TestAudioNode(context) as unknown as AudioNode,
      new TestAudioNode(context) as unknown as AudioNode,
      desiredEffects([
        {
          ...createDefaultEffectConfig("compressor", "comp", 0),
          enabled: true,
          sidechain: { channelId: "node-key:comp" },
        },
      ])
    );
    expect(controller.getRuntimeOutcome("unit").backend).toBe("official");

    // The key can't get its channels, so the insert falls back.
    runtime.connectSidechainSource.mockImplementation(() =>
      Promise.reject(new Error("No channels left"))
    );
    controller.connectKey(
      "node-key:comp",
      new TestAudioNode(context) as unknown as AudioNode
    );
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(outcomes.at(-1)).toMatchObject({
      backend: "compatibility",
      status: "ready",
    });
  });

  test("a keyed effect on a muted branch takes no key channels", async () => {
    const context = new TestAudioContext();
    const runtime = createRuntime();
    const controller = new EffectsController({
      createOfficialRuntime: () => runtime,
      notifyListeners: () => undefined,
      sounds: new Map(),
      workletProcessorUrl: () => "/worklet.js",
    });
    const split = createDefaultEffectConfig("fxComposite", "split", 0);
    if (split.type !== "fxComposite") {
      throw new Error("Missing Split");
    }
    const [first, second] = split.chains;
    if (!(first && second)) {
      throw new Error("Missing Split branches");
    }
    const keyed = {
      ...createDefaultEffectConfig("compressor", "comp", 0),
      enabled: true,
      sidechain: { channelId: "node-key:comp" },
    };
    controller.connectKey(
      "node-key:comp",
      new TestAudioNode(context) as unknown as AudioNode
    );
    await controller.attachInsert(
      "unit",
      new TestAudioNode(context) as unknown as AudioNode,
      new TestAudioNode(context) as unknown as AudioNode,
      desiredEffects([
        {
          ...split,
          chains: [
            { ...first, effects: [keyed], muted: true },
            {
              ...second,
              effects: [
                {
                  ...createDefaultEffectConfig("cheapReverb", "verb", 0),
                  enabled: true,
                },
              ],
            },
          ],
          enabled: true,
        },
      ])
    );

    const connected = runtime.connectSidechainSource.mock.calls as unknown as [
      string,
    ][];
    expect(connected.map(([id]) => id)).not.toContain("node-key:comp");
    controller.releaseKey("node-key:comp");
  });

  test("a knob that starts a second key listening reconciles, so that key registers", async () => {
    const context = new TestAudioContext();
    const runtime = createRuntime();
    const controller = new EffectsController({
      createOfficialRuntime: () => runtime,
      notifyListeners: () => undefined,
      sounds: new Map(),
      workletProcessorUrl: () => "/worklet.js",
    });
    const keyed = (id: string, enabled: boolean) => ({
      ...createDefaultEffectConfig("compressor", id, 0),
      enabled,
      sidechain: { channelId: `node-key:${id}` },
    });
    const keyTwo = new TestAudioNode(context) as unknown as AudioNode;
    controller.connectKey(
      "node-key:one",
      new TestAudioNode(context) as unknown as AudioNode
    );
    controller.connectKey("node-key:two", keyTwo);
    await controller.attachInsert(
      "unit",
      new TestAudioNode(context) as unknown as AudioNode,
      new TestAudioNode(context) as unknown as AudioNode,
      desiredEffects([keyed("one", true), keyed("two", false)])
    );
    const registered = () =>
      (runtime.connectSidechainSource.mock.calls as unknown as [string][]).map(
        ([id]) => id
      );
    expect(registered()).not.toContain("node-key:two");

    // A field write can't register the second key's channels.
    expect(controller.setEffectFields("unit", "two", keyed("two", true))).toBe(
      "structural"
    );
    // The reconcile that follows does.
    await controller.reconcile(
      "unit",
      desiredEffects([keyed("one", true), keyed("two", true)])
    );
    expect(runtime.connectSidechainSource).toHaveBeenCalledWith(
      "node-key:two",
      keyTwo,
      expect.any(Number),
      2
    );
    // With the same keys listening, a knob writes in place.
    expect(
      controller.setEffectFields("unit", "one", {
        ...keyed("one", true),
        threshold: -30,
      })
    ).toBe("applied");
  });

  test.each(["before", "after"] as const)(
    "an insert whose key can't get input channels falls back, its key connected %s it",
    async (order) => {
      const context = new TestAudioContext();
      const runtime = createRuntime();
      const full = new Error(
        "openDAW monitoring supports at most 8 input channels"
      );
      runtime.connectSidechainSource.mockRejectedValue(full);
      const controller = new EffectsController({
        createOfficialRuntime: () => runtime,
        createWorkletManager: () => createManager(context),
        notifyListeners: () => undefined,
        sounds: new Map(),
        workletProcessorUrl: () => "/worklet.js",
      });
      const key = new TestAudioNode(context) as unknown as AudioNode;
      const keyed = {
        ...createDefaultEffectConfig("compressor", "comp", 0),
        enabled: true,
        sidechain: { channelId: "node-key:comp" },
      };
      if (order === "before") {
        controller.connectKey("node-key:comp", key);
      }
      const outcome = await controller.attachInsert(
        "unit",
        new TestAudioNode(context) as unknown as AudioNode,
        new TestAudioNode(context) as unknown as AudioNode,
        desiredEffects([keyed], { sidechainSoundId: "node-key:comp" })
      );
      if (order === "after") {
        expect(outcome.backend).toBe("official");
        controller.connectKey("node-key:comp", key);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }

      // Never official without its key: the compatibility engine keys it.
      expect(controller.getRuntimeOutcome("unit")).toMatchObject({
        backend: "compatibility",
        ready: true,
      });
      const deleted = runtime.deleteSound.mock.calls as unknown as [string][];
      expect(deleted.map(([id]) => id)).toContain("unit");
    }
  );

  test("a key whose registration fails partway leaves no unit behind", async () => {
    const context = new TestAudioContext();
    const runtime = createRuntime();
    // As openDAW's runtime does, it keeps the unit it made before failing.
    const units = new Set<string>();
    runtime.connectSidechainSource.mockImplementation((id) => {
      units.add(id);
      return Promise.reject(new Error("No channels left"));
    });
    runtime.deleteSound.mockImplementation((id) => {
      units.delete(id);
    });
    const controller = new EffectsController({
      createOfficialRuntime: () => runtime,
      createWorkletManager: () => createManager(context),
      notifyListeners: () => undefined,
      sounds: new Map(),
      workletProcessorUrl: () => "/worklet.js",
    });
    await controller.attachInsert(
      "unit",
      new TestAudioNode(context) as unknown as AudioNode,
      new TestAudioNode(context) as unknown as AudioNode,
      desiredEffects(
        [
          {
            ...createDefaultEffectConfig("compressor", "comp", 0),
            enabled: true,
            sidechain: { channelId: "node-key:comp" },
          },
        ],
        { sidechainSoundId: "node-key:comp" }
      )
    );
    controller.connectKey(
      "node-key:comp",
      new TestAudioNode(context) as unknown as AudioNode
    );
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(controller.getRuntimeOutcome("unit").backend).toBe("compatibility");
    expect(units.has("node-key:comp")).toBe(false);
  });

  test("exposes openDAW performance data without exposing its Project", () => {
    const runtime = createRuntime();
    const controller = new EffectsController({
      createOfficialRuntime: () => runtime,
      notifyListeners: () => undefined,
      sounds: new Map(),
      workletProcessorUrl: () => "/worklet.js",
    });
    Object.assign(controller as object, { officialRuntime: runtime });

    expect(controller.getPerformanceSnapshot()).toBe(
      runtime.getPerformanceSnapshot()
    );
  });

  test.each([true, false])(
    "direct knobs keep the selected backend (official=%s)",
    async (official) => {
      Object.defineProperty(globalThis, "crossOriginIsolated", {
        configurable: true,
        value: official,
      });
      const context = new TestAudioContext();
      const source = new TestAudioNode(context);
      const destination = new TestAudioNode(context);
      const runtime = createRuntime();
      let liveThreshold = 0;
      runtime.writeEffect.mockImplementation((_soundId, _effectId, written) => {
        if (written.type === "compressor") {
          liveThreshold = written.threshold;
        }
        return "applied";
      });
      const manager = createManager(context);
      const controller = new EffectsController({
        createOfficialRuntime: () => runtime,
        createWorkletManager: () => manager,
        notifyListeners: () => undefined,
        sounds: new Map([["lane", sound("lane", source)]]),
        workletProcessorUrl: () => "/worklet.js",
      });
      const config = {
        ...createDefaultEffectConfig("compressor", "comp", 0),
        enabled: true,
      };
      await controller.reconcile("lane", desiredEffects([config]));
      await controller.connectGraph(
        "lane",
        source as unknown as AudioNode,
        destination as unknown as AudioNode
      );
      const connections = [...source.connections];
      const edited = { ...config, threshold: -23 };
      expect(controller.setEffectFields("lane", config.id, edited)).toBe(
        official ? "applied" : "structural"
      );
      if (!official) {
        await controller.reconcile("lane", desiredEffects([edited]));
      }
      expect(controller.getRuntimeOutcome("lane").backend).toBe(
        official ? "official" : "compatibility"
      );
      expect([...source.connections]).toEqual(connections);
      if (official) {
        expect(liveThreshold).toBe(-23);
      } else {
        expect(manager.updateEffect).toHaveBeenCalledWith(
          "lane",
          config.id,
          expect.objectContaining({ threshold: -23 })
        );
      }
      controller.cleanup();
    }
  );

  test.each(["throw", "unavailable"] as const)(
    "a container edit keeps its failed descendant pending (%s)",
    async (failure) => {
      const context = new TestAudioContext();
      const source = new TestAudioNode(context);
      const destination = new TestAudioNode(context);
      const child = {
        ...createDefaultEffectConfig("compressor", "comp", 0),
        enabled: true,
      };
      const container = {
        ...createDefaultEffectConfig("fxComposite", "bus", 0),
        enabled: true,
      };
      container.chains[0].effects = [child];
      let liveGain = container.chains[0].gain;
      let liveThreshold = child.threshold;
      const runtime = {
        ...createRuntime(),
        writeEffect: mock(
          (
            _soundId: string,
            _effectId: string,
            config: EffectConfig
          ): EffectWriteResult => {
            if (config.type === "fxComposite") {
              liveGain = config.chains[0].gain;
              return "applied";
            }
            if (failure === "throw") {
              throw new Error("Descendant write failed");
            }
            return "unavailable";
          }
        ),
      };
      const applyEffects = (effects: readonly EffectConfig[]): undefined => {
        const [parent] = effects;
        if (parent.type === "fxComposite") {
          liveGain = parent.chains[0].gain;
          const [compressor] = parent.chains[0].effects;
          if (compressor.type === "compressor") {
            liveThreshold = compressor.threshold;
          }
        }
      };
      runtime.syncEffects.mockImplementation((_soundId, effects) =>
        applyEffects(effects)
      );
      runtime.connectSound.mockImplementation(
        (_soundId, _source, _destination, _generation, _channels, settings) => {
          if (settings) {
            applyEffects(settings.effects);
          }
          return Promise.resolve(true);
        }
      );
      const controller = new EffectsController({
        createOfficialRuntime: () => runtime,
        createWorkletManager: () => createManager(context),
        notifyListeners: () => undefined,
        sounds: new Map([["lane", sound("lane", source)]]),
        workletProcessorUrl: () => "/worklet.js",
      });
      try {
        await controller.reconcile("lane", desiredEffects([container]));
        await controller.connectGraph(
          "lane",
          source as unknown as AudioNode,
          destination as unknown as AudioNode
        );
        const editedChild = { ...child, threshold: -23 };
        // Only fields change: kit treats a changed chain layout as structural.
        const edited = {
          ...container,
          chains: container.chains.map((chain, index) =>
            index === 0
              ? { ...chain, effects: [editedChild], gain: 0.5 }
              : chain
          ),
        };
        expect(controller.setEffectFields("lane", container.id, edited)).toBe(
          "applied"
        );
        if (failure === "throw") {
          expect(() =>
            controller.setEffectFields("lane", child.id, editedChild)
          ).toThrow("Descendant write failed");
        } else {
          expect(
            controller.setEffectFields("lane", child.id, editedChild)
          ).toBe("unavailable");
        }
        expect(liveGain).toBe(0.5);
        expect(liveThreshold).toBe(child.threshold);
        await controller.reconcile("lane", desiredEffects([edited]));
        expect(liveGain).toBe(0.5);
        expect(liveThreshold).toBe(-23);
      } finally {
        controller.cleanup();
      }
    }
  );

  test("a knob edited during connection becomes the connected authored value", async () => {
    const context = new TestAudioContext();
    const source = new TestAudioNode(context);
    const runtime = createRuntime();
    const connecting = Promise.withResolvers<boolean>();
    runtime.connectSound.mockImplementation(() => connecting.promise);
    let connectedEffects: readonly import("../dsp/effects/types.js").EffectConfig[] =
      [];
    runtime.syncEffects.mockImplementation((_soundId, effects) => {
      connectedEffects = effects;
    });
    const controller = new EffectsController({
      createOfficialRuntime: () => runtime,
      notifyListeners: () => undefined,
      sounds: new Map([["lane", sound("lane", source)]]),
      workletProcessorUrl: () => "/worklet.js",
    });
    const config = {
      ...createDefaultEffectConfig("compressor", "comp", 0),
      enabled: true,
    };
    await controller.reconcile("lane", desiredEffects([config]));
    const connected = controller.connectGraph(
      "lane",
      source as unknown as AudioNode,
      new TestAudioNode(context) as unknown as AudioNode
    );
    expect(
      await controller.setEffectFields("lane", config.id, {
        ...config,
        threshold: -27,
      })
    ).toBe("applied");
    connecting.resolve(true);
    await connected;
    expect(connectedEffects).toEqual([{ ...config, threshold: -27 }]);
    expect(controller.getRuntimeOutcome("lane").backend).toBe("official");
    controller.cleanup();
  });

  test("publishes readiness once connected, and transient writes stay unauthored", async () => {
    const context = new TestAudioContext();
    const source = new TestAudioNode(context);
    const runtime = createRuntime();
    const controller = new EffectsController({
      createOfficialRuntime: () => runtime,
      notifyListeners: () => undefined,
      sounds: new Map([["lane", sound("lane", source)]]),
      workletProcessorUrl: () => "/worklet.js",
    });
    const config = {
      ...createDefaultEffectConfig("compressor", "comp", 0),
      enabled: true,
    };
    await controller.reconcile("lane", desiredEffects([config]));
    await controller.connectGraph(
      "lane",
      source as unknown as AudioNode,
      new TestAudioNode(context) as unknown as AudioNode
    );
    controller.pauseSource("lane");
    const connecting = Promise.withResolvers<boolean>();
    let liveThreshold = config.threshold;
    let connected: readonly import("../dsp/effects/types.js").EffectConfig[] =
      [];
    runtime.connectSound.mockImplementation(
      (_id, _source, _destination, _generation, _channels, settings) => {
        connected = settings?.effects ?? [];
        liveThreshold = config.threshold;
        return connecting.promise;
      }
    );
    runtime.writeEffect.mockImplementation((_id, _effectId, written) => {
      if (written.type === "compressor") {
        liveThreshold = written.threshold;
      }
      return "applied";
    });
    const ready = Promise.withResolvers<void>();
    const unsubscribe = controller.subscribeRuntimeOutcome(
      "lane",
      (outcome) => {
        if (outcome.backend === "official" && outcome.ready) {
          controller.setEffectFields(
            "lane",
            config.id,
            { ...config, threshold: -12 },
            true
          );
          ready.resolve();
        }
      }
    );
    controller.resumeSource("lane");
    expect(liveThreshold).toBe(config.threshold);
    connecting.resolve(true);
    await ready.promise;
    expect(liveThreshold).toBe(-12);
    // The next connection still receives the authored compressor value.
    controller.resumeSource("lane");
    expect(connected).toEqual([config]);
    unsubscribe();
    controller.cleanup();
  });

  test("a throwing outcome listener leaves the backend and other listeners working", async () => {
    const context = new TestAudioContext();
    const source = new TestAudioNode(context);
    const controller = new EffectsController({
      createOfficialRuntime: () => createRuntime(),
      notifyListeners: () => undefined,
      sounds: new Map([["lane", sound("lane", source)]]),
      workletProcessorUrl: () => "/worklet.js",
    });
    const config = {
      ...createDefaultEffectConfig("compressor", "comp", 0),
      enabled: true,
    };
    await controller.reconcile("lane", desiredEffects([config]));
    await controller.connectGraph(
      "lane",
      source as unknown as AudioNode,
      new TestAudioNode(context) as unknown as AudioNode
    );
    const unsubscribeFailed = controller.subscribeRuntimeOutcome("lane", () => {
      throw new Error("Overlay listener failed");
    });
    const observed: string[] = [];
    const unsubscribeHealthy = controller.subscribeRuntimeOutcome(
      "lane",
      (outcome) => {
        if (outcome.ready && outcome.backend) {
          observed.push(outcome.backend);
        }
      }
    );
    try {
      const outcome = await controller.reconcile(
        "lane",
        desiredEffects([{ ...config, threshold: -27 }])
      );
      expect(outcome).toEqual({
        backend: "official",
        ready: true,
        status: "ready",
      });
      expect(controller.getRuntimeOutcome("lane")).toEqual(outcome);
      expect(observed).toEqual(["official"]);
    } finally {
      unsubscribeFailed();
      unsubscribeHealthy();
      controller.cleanup();
    }
  });

  test("runtime outcome subscriptions survive sound cleanup until unsubscribed", async () => {
    const context = new TestAudioContext();
    const source = new TestAudioNode(context);
    const controller = new EffectsController({
      createOfficialRuntime: () => createRuntime(),
      notifyListeners: () => undefined,
      sounds: new Map([["lane", sound("lane", source)]]),
      workletProcessorUrl: () => "/worklet.js",
    });
    const config = {
      ...createDefaultEffectConfig("compressor", "comp", 0),
      enabled: true,
    };
    const ready: string[] = [];
    const unsubscribe = controller.subscribeRuntimeOutcome(
      "lane",
      (outcome) => {
        if (outcome.ready && outcome.backend) {
          ready.push(outcome.backend);
        }
      }
    );
    const connect = async () => {
      await controller.reconcile("lane", desiredEffects([config]));
      await controller.connectGraph(
        "lane",
        source as unknown as AudioNode,
        new TestAudioNode(context) as unknown as AudioNode
      );
    };
    await connect();
    controller.cleanupSound("lane");
    await connect();
    expect(ready).toEqual(["official", "official"]);
    unsubscribe();
    controller.cleanupSound("lane");
    await connect();
    expect(ready).toEqual(["official", "official"]);
    controller.cleanup();
  });

  test("a knob edited while the key source registers reaches the connected runtime", async () => {
    const context = new TestAudioContext();
    const source = new TestAudioNode(context);
    const key = new TestAudioNode(context);
    const runtime = createRuntime();
    const registering = Promise.withResolvers<void>();
    const registered = Promise.withResolvers<boolean>();
    let liveThreshold = 0;
    const apply = (effects: DesiredEffectsState["tree"]) => {
      const config = effects.find((effect) => effect.type === "compressor");
      if (config?.type === "compressor") {
        liveThreshold = config.threshold;
      }
    };
    runtime.connectSound.mockImplementation(
      (_id, _source, _destination, _generation, _channels, settings) => {
        apply(settings?.effects ?? []);
        return Promise.resolve(true);
      }
    );
    runtime.syncEffects.mockImplementation((_id, effects) => {
      apply(effects);
    });
    runtime.writeEffect.mockImplementation((_id, _effectId, written) => {
      apply([written]);
      return "applied";
    });
    runtime.connectSidechainSource.mockImplementation(() => {
      registering.resolve();
      return registered.promise;
    });
    const controller = new EffectsController({
      createOfficialRuntime: () => runtime,
      notifyListeners: () => undefined,
      sounds: new Map([
        ["lane", sound("lane", source)],
        ["key", sound("key", key)],
      ]),
      workletProcessorUrl: () => "/worklet.js",
    });
    const destination = new TestAudioNode(context) as unknown as AudioNode;
    await controller.connectGraph(
      "key",
      key as unknown as AudioNode,
      destination
    );
    const config = {
      ...createDefaultEffectConfig("compressor", "comp", 0),
      enabled: true,
      sidechain: { channelId: "key" },
    };
    await controller.reconcile(
      "lane",
      desiredEffects([config], { sidechainSoundId: "key" })
    );
    const connected = controller.connectGraph(
      "lane",
      source as unknown as AudioNode,
      destination
    );
    await registering.promise;
    expect(
      controller.setEffectFields("lane", config.id, {
        ...config,
        threshold: -27,
      })
    ).toBe("applied");
    registered.resolve(true);
    await connected;
    expect(liveThreshold).toBe(-27);
    expect(controller.getRuntimeOutcome("lane").backend).toBe("official");
    controller.cleanup();
  });

  test("disabled effect knobs update the bypassed lane without reconnecting", async () => {
    const context = new TestAudioContext();
    const source = new TestAudioNode(context);
    const runtime = createRuntime();
    const controller = new EffectsController({
      createOfficialRuntime: () => runtime,
      notifyListeners: () => undefined,
      sounds: new Map([["lane", sound("lane", source)]]),
      workletProcessorUrl: () => "/worklet.js",
    });
    const config = {
      ...createDefaultEffectConfig("compressor", "comp", 0),
      enabled: false,
    };
    await controller.reconcile("lane", desiredEffects([config]));
    await controller.connectGraph(
      "lane",
      source as unknown as AudioNode,
      new TestAudioNode(context) as unknown as AudioNode
    );
    const edited = { ...config, threshold: -27 };
    expect(controller.setEffectFields("lane", config.id, edited)).toBe(
      "applied"
    );
    expect(
      (await controller.reconcile("lane", desiredEffects([edited]))).backend
    ).toBe("bypass");
    runtime.connectSound.mockImplementation(
      (_id, _source, _destination, _generation, _channels, settings) => {
        expect(settings?.effects).toEqual([{ ...edited, enabled: true }]);
        return Promise.resolve(true);
      }
    );
    await controller.reconcile(
      "lane",
      desiredEffects([{ ...edited, enabled: true }])
    );
    expect(controller.getRuntimeOutcome("lane").backend).toBe("official");
    controller.cleanup();
  });

  test("exposes desired-state reconciliation instead of granular Effects mutations", () => {
    const controllerMutations = [
      "add",
      "remove",
      "update",
      "reorder",
      "setDryWet",
      "setTempo",
      "setSidechain",
      "prepare",
      "getWorkletManager",
    ];
    const managerMutations = [
      "addEffect",
      "removeEffect",
      "updateEffect",
      "reorderEffects",
      "setEffectsDryWet",
      "setEffectsTempo",
      "setEffectsSidechain",
      "ensureEffectsReady",
      "getWorkletManager",
    ] as const;
    const managerHasNoGranularMutation: Extract<
      keyof AudioManager,
      (typeof managerMutations)[number]
    > extends never
      ? true
      : false = true;

    expect(
      controllerMutations.filter((name) => name in EffectsController.prototype)
    ).toEqual([]);
    expect(managerHasNoGranularMutation).toBe(true);
  });

  test("reconciles one desired snapshot when the graph becomes ready", async () => {
    const context = new TestAudioContext();
    const filter = new TestAudioNode(context);
    const destination = new TestAudioNode(context);
    const manager = createManager(context);
    const controller = new EffectsController({
      createWorkletManager: () => manager,
      notifyListeners: () => undefined,
      sounds: new Map([["target", sound("target", filter)]]),
      workletProcessorUrl: () => "/worklet.js",
    });
    const keyedDelay = compatibilityOnly();
    const desired: DesiredEffectsState = {
      dryWet: 0.4,
      sidechainSoundId: null,
      tempo: 128,
      tree: [keyedDelay],
    };

    expect(await controller.reconcile("target", desired)).toEqual({
      backend: null,
      ready: false,
      status: "inactive",
    });
    await controller.connectGraph(
      "target",
      filter as unknown as AudioNode,
      destination as unknown as AudioNode
    );

    expect(controller.getRuntimeOutcome("target")).toEqual({
      backend: "compatibility",
      fallback: "unsupported-config:delay",
      ready: true,
      status: "ready",
    });
  });

  test("keeps the dry graph active when compatibility initialization fails", async () => {
    const context = new TestAudioContext();
    const filter = new TestAudioNode(context);
    const manager = createManager(context);
    const failure = new Error("compatibility unavailable");
    (manager.init as ReturnType<typeof mock>).mockRejectedValue(failure);
    const controller = new EffectsController({
      createWorkletManager: () => manager,
      notifyListeners: () => undefined,
      sounds: new Map([["target", sound("target", filter)]]),
      workletProcessorUrl: () => "/worklet.js",
    });
    const keyedDelay = compatibilityOnly();
    await controller.reconcile("target", desiredEffects([keyedDelay]));

    expect(
      await controller.connectGraph(
        "target",
        filter as unknown as AudioNode,
        new TestAudioNode(context) as unknown as AudioNode
      )
    ).toBe(true);
    expect(controller.getRuntimeOutcome("target")).toEqual({
      backend: "bypass",
      error: failure,
      ready: true,
      status: "failed",
    });
  });

  test("connects a dry graph without creating an effects runtime", async () => {
    const context = new TestAudioContext();
    const filter = new TestAudioNode(context);
    const createOfficialRuntime = mock(() => createRuntime());
    const createWorkletManager = mock(() => createManager(context));
    const controller = new EffectsController({
      createOfficialRuntime,
      createWorkletManager,
      notifyListeners: () => undefined,
      sounds: new Map([["dry", sound("dry", filter)]]),
      workletProcessorUrl: () => "/worklet.js",
    });

    expect(
      await controller.connectGraph(
        "dry",
        filter as unknown as AudioNode,
        new TestAudioNode(context) as unknown as AudioNode
      )
    ).toBe(true);
    expect(createOfficialRuntime).not.toHaveBeenCalled();
    expect(createWorkletManager).not.toHaveBeenCalled();
    expect(controller.getRuntimeOutcome("dry")).toEqual({
      backend: "bypass",
      ready: true,
      status: "ready",
    });
  });

  test("selects the official adapter for an official desired tree", async () => {
    const context = new TestAudioContext();
    const filter = new TestAudioNode(context);
    const runtime = createRuntime();
    const createWorkletManager = mock(() => createManager(context));
    const controller = new EffectsController({
      createOfficialRuntime: () => runtime,
      createWorkletManager,
      notifyListeners: () => undefined,
      sounds: new Map([["target", sound("target", filter)]]),
      workletProcessorUrl: () => "/worklet.js",
    });
    const reverb = createDefaultEffectConfig("plateReverb", "reverb", 0);
    reverb.enabled = true;
    await controller.reconcile("target", {
      dryWet: 0.7,
      sidechainSoundId: null,
      tempo: 124,
      tree: [reverb],
    });
    const destination = new TestAudioNode(context);

    await controller.connectGraph(
      "target",
      filter as unknown as AudioNode,
      destination as unknown as AudioNode,
      1
    );

    expect(controller.getRuntimeOutcome("target")).toEqual({
      backend: "official",
      ready: true,
      status: "ready",
    });
    expect(createWorkletManager).not.toHaveBeenCalled();
    expect(runtime.connectSound.mock.calls[0]?.[4]).toBe(1);
  });

  test("toggling one official effect retains the other enabled effect and sends both devices", async () => {
    const context = new TestAudioContext();
    const filter = new TestAudioNode(context);
    const runtime = createRuntime();
    const createWorkletManager = mock(() => createManager(context));
    const controller = new EffectsController({
      createOfficialRuntime: () => runtime,
      createWorkletManager,
      notifyListeners: () => undefined,
      sounds: new Map([["target", sound("target", filter)]]),
      workletProcessorUrl: () => "/worklet.js",
    });
    const reverb = {
      ...createDefaultEffectConfig("plateReverb", "reverb", 0),
      enabled: true,
    };
    const disabledOfficial = createDefaultEffectConfig("delay", "disabled", 1);
    const survivor = {
      ...createDefaultEffectConfig("compressor", "survivor", 2),
      enabled: true,
    };
    const tree = [reverb, disabledOfficial, survivor];
    await controller.reconcile("target", desiredEffects(tree));
    await controller.connectGraph(
      "target",
      filter as unknown as AudioNode,
      new TestAudioNode(context) as unknown as AudioNode
    );
    for (const enabled of [false, true]) {
      const updated = { ...reverb, enabled };
      // biome-ignore lint/performance/noAwaitInLoops: consecutive desired states retain the same runtime
      await controller.reconcile(
        "target",
        desiredEffects([updated, disabledOfficial, survivor])
      );
      expect(controller.getRuntimeOutcome("target")).toEqual({
        backend: "official",
        ready: true,
        status: "ready",
      });
      expect(runtime.connectSound.mock.calls.at(-1)?.[5]).toEqual({
        dryWet: 1,
        effects: [updated, disabledOfficial, survivor],
        tempo: 120,
      });
      expect(runtime.deleteSound).not.toHaveBeenCalled();
      expect(createWorkletManager).not.toHaveBeenCalled();
    }
    await controller.reconcile("target", desiredEffects([]));
    expect(controller.getRuntimeOutcome("target").backend).toBe("bypass");
  });

  test.each(["disabled", "dry"] as const)(
    "%s settings select the same backend after an official connection or a fresh start",
    async (mode) => {
      const context = new TestAudioContext();
      const previousFilter = new TestAudioNode(context);
      const freshFilter = new TestAudioNode(context);
      const runtime = createRuntime();
      const controller = new EffectsController({
        createOfficialRuntime: () => runtime,
        notifyListeners: () => undefined,
        sounds: new Map([
          ["previous", sound("previous", previousFilter)],
          ["fresh", sound("fresh", freshFilter)],
        ]),
        workletProcessorUrl: () => "/worklet.js",
      });
      const reverb = {
        ...createDefaultEffectConfig("plateReverb", "reverb", 0),
        enabled: true,
      };
      await controller.reconcile("previous", desiredEffects([reverb]));
      await controller.connectGraph(
        "previous",
        previousFilter as unknown as AudioNode,
        new TestAudioNode(context) as unknown as AudioNode
      );
      expect(controller.getRuntimeOutcome("previous").backend).toBe("official");
      const desired = desiredEffects(
        [{ ...reverb, enabled: mode !== "disabled" }],
        { dryWet: mode === "dry" ? 0 : 1 }
      );
      await controller.reconcile("previous", desired);
      await controller.reconcile("fresh", desired);
      await controller.connectGraph(
        "fresh",
        freshFilter as unknown as AudioNode,
        new TestAudioNode(context) as unknown as AudioNode
      );
      expect(controller.getRuntimeOutcome("previous")).toEqual(
        controller.getRuntimeOutcome("fresh")
      );
      expect(controller.getRuntimeOutcome("previous").backend).toBe("bypass");
      expect(runtime.deleteSound).toHaveBeenCalledWith(
        "previous",
        expect.any(Number)
      );
      expect(runtime.connectSound).toHaveBeenCalledTimes(1);
      controller.cleanup();
    }
  );

  test("falls back to compatibility with the same desired tree", async () => {
    const context = new TestAudioContext();
    const filter = new TestAudioNode(context);
    const runtime = createRuntime();
    runtime.connectSound.mockRejectedValue(new Error("official unavailable"));
    const manager = createManager(context);
    const controller = new EffectsController({
      createOfficialRuntime: () => runtime,
      createWorkletManager: () => manager,
      notifyListeners: () => undefined,
      sounds: new Map([["target", sound("target", filter)]]),
      workletProcessorUrl: () => "/worklet.js",
    });
    const reverb = createDefaultEffectConfig("plateReverb", "reverb", 0);
    reverb.enabled = true;
    await controller.reconcile("target", {
      dryWet: 0.7,
      sidechainSoundId: null,
      tempo: 124,
      tree: [reverb],
    });

    await controller.connectGraph(
      "target",
      filter as unknown as AudioNode,
      new TestAudioNode(context) as unknown as AudioNode
    );

    expect(controller.getRuntimeOutcome("target")).toEqual({
      backend: "compatibility",
      fallback: "startup-failed",
      ready: true,
      status: "ready",
    });
  });

  test("a runtime that failed to start stays failed until let go, and a healthy one stays", async () => {
    const context = new TestAudioContext();
    const filter = new TestAudioNode(context);
    const failed = { ...createRuntime(), startupFailed: true };
    failed.connectSound.mockRejectedValue(new Error("openDAW didn't start"));
    const started = createRuntime();
    const runtimes: EffectsGraphRuntime[] = [failed, started];
    const created: EffectsGraphRuntime[] = [];
    const controller = new EffectsController({
      createOfficialRuntime: () => {
        const runtime = runtimes.shift() as EffectsGraphRuntime;
        created.push(runtime);
        return runtime;
      },
      createWorkletManager: () => createManager(context),
      notifyListeners: () => undefined,
      sounds: new Map(["one", "two"].map((id) => [id, sound(id, filter)])),
      workletProcessorUrl: () => "/worklet.js",
    });
    const connect = async (id: string) => {
      controller.cleanupSound(id);
      await controller.reconcile(id, desiredEffects([stereoReverb(id)]));
      await controller.connectGraph(
        id,
        filter as unknown as AudioNode,
        new TestAudioNode(context) as unknown as AudioNode
      );
      return controller.getRuntimeOutcome(id);
    };

    expect(await connect("one")).toMatchObject({ fallback: "startup-failed" });
    expect(await connect("two")).toMatchObject({ fallback: "startup-failed" });
    expect(created).toEqual([failed]);

    controller.discardFailedRuntime();
    expect(await connect("one")).toEqual({
      backend: "official",
      ready: true,
      status: "ready",
    });
    controller.discardFailedRuntime();
    expect(await connect("two")).toMatchObject({ backend: "official" });
    expect(created).toEqual([failed, started]);
    expect(started.cleanup).not.toHaveBeenCalled();
  });

  describe("when no engine loads, as in the seconds of an update", () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    /** Two decks with effects, whose files aren't there until `arrive`. */
    const open = async (effects = (id: string) => [stereoReverb(id)]) => {
      const context = new TestAudioContext();
      const filter = new TestAudioNode(context);
      const addresses: string[] = [];
      let engines = 0;
      let isThere = false;
      const controller = new EffectsController({
        createOfficialRuntime: () => {
          engines += 1;
          const runtime = { ...createRuntime(), startupFailed: !isThere };
          if (!isThere) {
            runtime.connectSound.mockRejectedValue(new Error("No such file"));
          }
          return runtime;
        },
        createWorkletManager: (_context, address) => {
          addresses.push(address);
          return Object.assign(createManager(context), {
            init: () => Promise.reject(new Error("No such file")),
          });
        },
        notifyListeners: () => undefined,
        sounds: new Map(["one", "two"].map((id) => [id, sound(id, filter)])),
        workletProcessorUrl: () => "/worklet.js",
      });
      for (const id of ["one", "two"]) {
        await controller.reconcile(id, desiredEffects(effects(id)));
        await controller.connectGraph(
          id,
          filter as unknown as AudioNode,
          new TestAudioNode(context) as unknown as AudioNode
        );
      }
      return {
        addresses,
        arrive: () => {
          isThere = true;
        },
        controller,
        engines: () => engines,
        play: () =>
          ["one", "two"].map((id) => controller.getRuntimeOutcome(id).backend),
        wait: async (seconds: number) => {
          jest.advanceTimersByTime(seconds * 1000);
          for (let turn = 0; turn < 50; turn += 1) {
            await Promise.resolve();
          }
        },
      };
    };

    test("plays dry and tries again, each time under a new address", async () => {
      const { addresses, arrive, engines, play, wait } = await open();
      expect(play()).toEqual(["bypass", "bypass"]);
      const last = addresses.at(-1);
      const before = engines();
      await wait(1.9);
      expect(engines()).toBe(before);
      await wait(0.1);
      expect(engines()).toBeGreaterThan(before);
      expect(addresses.at(-1)).not.toBe(last);
      expect(play()).toEqual(["bypass", "bypass"]);

      arrive();
      await wait(4);
      expect(play()).toEqual(["official", "official"]);
      const { length } = addresses;
      await wait(200);
      expect(addresses).toHaveLength(length);
    });

    test("asks at once when effects are turned off and on", async () => {
      const { arrive, controller, play } = await open();
      arrive();
      await controller.reconcile("one", desiredEffects([]));
      await controller.reconcile("one", desiredEffects([stereoReverb("one")]));
      expect(play()).toEqual(["official", "bypass"]);
    });

    test("tries again when an effect is turned on just then", async () => {
      const { arrive, controller, play, wait } = await open(() => []);
      await controller.reconcile("one", desiredEffects([stereoReverb("one")]));
      arrive();
      await wait(2);
      expect(play()[0]).toBe("official");
    });

    test("gives up after two minutes", async () => {
      const { engines, wait } = await open();
      for (const seconds of [2, 4, 8, 16, 32, 64]) {
        const before = engines();
        await wait(seconds);
        expect(engines()).toBeGreaterThan(before);
      }
      const before = engines();
      await wait(1000);
      expect(engines()).toBe(before);
    });

    test("stops when all is over", async () => {
      const { controller, engines, wait } = await open();
      const before = engines();
      controller.cleanup();
      await wait(10);
      expect(engines()).toBe(before);
    });
  });

  test("uses compatibility when a fifth stereo input exceeds openDAW's monitoring limit", async () => {
    const context = new TestAudioContext();
    const filter = new TestAudioNode(context);
    const runtime = createRuntime();
    const ids = ["one", "two", "three", "four", "five"];
    const controller = new EffectsController({
      createOfficialRuntime: () => runtime,
      createWorkletManager: () => createManager(context),
      notifyListeners: () => undefined,
      sounds: new Map(ids.map((id) => [id, sound(id, filter)])),
      workletProcessorUrl: () => "/worklet.js",
    });
    for (const id of ids) {
      const reverb = createDefaultEffectConfig(
        "plateReverb",
        `reverb-${id}`,
        0
      );
      reverb.enabled = true;
      // biome-ignore lint/performance/noAwaitInLoops: fill the shared runtime before rejecting the fifth input
      await controller.reconcile(id, desiredEffects([reverb]));
      if (id === "five") {
        runtime.connectSound.mockRejectedValueOnce(
          new MonitoringChannelsFullError({
            message: "openDAW monitoring supports at most 8 input channels",
          })
        );
      }
      expect(
        await controller.connectGraph(
          id,
          filter as unknown as AudioNode,
          new TestAudioNode(context) as unknown as AudioNode
        )
      ).toBe(true);
      expect(controller.getRuntimeOutcome(id)).toEqual({
        backend: id === "five" ? "compatibility" : "official",
        fallback: id === "five" ? "capacity" : undefined,
        ready: true,
        status: "ready",
      });
    }
  });

  test.each(["removed", "switched to dry"] as const)(
    "an insert that fell back for channels returns to openDAW once a sound is %s",
    async (release) => {
      const h = createCapacityHarness(["one", "two", "three", "four", "five"]);
      for (const id of ["one", "two", "three", "four", "five"]) {
        // biome-ignore lint/performance/noAwaitInLoops: fill the shared runtime in order
        await h.connect(id, [stereoReverb(id)]);
      }
      expect(h.controller.getRuntimeOutcome("five")).toMatchObject({
        backend: "compatibility",
        fallback: "capacity",
      });

      let pending: Promise<unknown> = Promise.resolve();
      if (release === "removed") {
        h.controller.cleanupSound("one");
      } else {
        pending = h.reconcile("one", []);
      }
      await h.settle();
      await pending;

      // No edit or restart: the freed channels bring it back.
      expect(h.controller.getRuntimeOutcome("five")).toEqual({
        backend: "official",
        ready: true,
        status: "ready",
      });
      expect(new Set(h.held.keys())).toEqual(
        new Set(["two", "three", "four", "five"])
      );
      // An unchanged reconcile keeps it there.
      expect(await h.reconcile("five", [stereoReverb("five")])).toEqual({
        backend: "official",
        ready: true,
        status: "ready",
      });
    }
  );

  test.each([1, 2])(
    "inserts with their own keys ask once each when %i sounds go at once, and settle",
    async (removed) => {
      const ids = ["one", "two", "three", "four", "five", "six"];
      const h = createCapacityHarness(ids);
      for (const id of ids.slice(0, 4)) {
        // biome-ignore lint/performance/noAwaitInLoops: fill the shared runtime in order
        await h.connect(id, [stereoReverb(id)]);
      }
      // Each needs four channels: its input and its key's.
      for (const id of ["five", "six"]) {
        h.controller.connectKey(`node-key:${id}`, h.node());
        // biome-ignore lint/performance/noAwaitInLoops: fill the shared runtime in order
        await h.connect(id, [keyedCompressor(id, `node-key:${id}`)]);
        expect(h.controller.getRuntimeOutcome(id).fallback).toBe("capacity");
      }
      const attempts = h.runtime.connectSound.mock.calls.length;

      for (const id of ids.slice(0, removed)) {
        h.controller.cleanupSound(id);
      }
      await h.settle();

      // One signal for both; each asks once, in turn, and what a failed
      // ask took frees nothing that would ask again.
      expect(h.signals).toBe(1);
      expect(h.runtime.connectSound.mock.calls.length - attempts).toBe(2);
      expect(h.used()).toBeLessThanOrEqual(8);
      expect(h.controller.getRuntimeOutcome("five").backend).toBe(
        removed === 2 ? "official" : "compatibility"
      );
      expect(h.controller.getRuntimeOutcome("six").fallback).toBe("capacity");
    }
  );

  test("inserts openDAW was too full for ask in turn after an edit too, keeping their keys", async () => {
    const h = createCapacityHarness(["one", "two", "a", "b"]);
    await h.connect("one", [stereoReverb("one")]);
    await h.connect("two", [stereoReverb("two")]);
    h.controller.connectKey("node-key:shared", h.node());
    const keyed = (id: string, keys: string[]) =>
      keys.map((key, order) => ({
        ...keyedCompressor(`${id}-${key}`, `node-key:${key}`),
        order,
      }));
    // Four channels are free, and each needs six: its input, the key both
    // share and its own.
    for (const id of ["a", "b"]) {
      h.controller.connectKey(`node-key:${id}`, h.node());
      // biome-ignore lint/performance/noAwaitInLoops: fill the shared runtime in order
      await h.connect(id, keyed(id, ["shared", id]));
      expect(h.controller.getRuntimeOutcome(id).fallback).toBe("capacity");
    }
    expect(h.used()).toBe(4);

    // Both drop their own key at once: one fits, keyed.
    const edits = Promise.all(
      ["a", "b"].map((id) => h.reconcile(id, keyed(id, ["shared"])))
    );
    await h.settle();
    await edits;

    const official = ["a", "b"].filter(
      (id) => h.controller.getRuntimeOutcome(id).backend === "official"
    );
    expect(official).toHaveLength(1);
    const [fits] = official;
    expect(h.held.get("node-key:shared")).toBe(2);
    expect(h.used()).toBe(8);
    expect(h.peak).toBeLessThanOrEqual(8);
    expect(
      h.controller.getRuntimeOutcome(fits === "a" ? "b" : "a")
    ).toMatchObject({ backend: "compatibility", fallback: "capacity" });
  });

  test("an insert already keying another asks only for its own key's channels", async () => {
    const h = createCapacityHarness(["keyed", "key", "three", "four"]);
    h.controller.connectKey("node-key:key", h.node());
    await h.connect("key", []);
    // Its channels as the key of an official insert…
    await h.connect("keyed", [keyedCompressor("keyed", "key")]);
    await h.connect("three", [stereoReverb("three")]);
    await h.connect("four", [stereoReverb("four")]);
    expect(h.used()).toBe(8);

    // …leave no room for its own key, and it keys "keyed" still.
    const reconcile = h.reconcile("key", [
      keyedCompressor("key", "node-key:key"),
    ]);
    await h.settle();
    await reconcile;
    expect(h.controller.getRuntimeOutcome("key")).toMatchObject({
      backend: "compatibility",
      fallback: "capacity",
    });
    expect(h.held.get("key")).toBe(2);
    expect(h.signals).toBe(0);

    // Two channels are all it needs.
    h.controller.cleanupSound("three");
    await h.settle();
    expect(h.controller.getRuntimeOutcome("key")).toEqual({
      backend: "official",
      ready: true,
      status: "ready",
    });
    expect(new Set(h.held.keys())).toEqual(
      new Set(["keyed", "key", "four", "node-key:key"])
    );
    expect(h.signals).toBe(1);
  });

  test("reports a ready bypass when resumed runtime selection fails", async () => {
    const context = new TestAudioContext();
    const filter = new TestAudioNode(context);
    const manager = createManager(context);
    const failure = new Error("compatibility unavailable");
    (manager.init as ReturnType<typeof mock>).mockRejectedValue(failure);
    const controller = new EffectsController({
      createWorkletManager: () => manager,
      notifyListeners: () => undefined,
      sounds: new Map([["target", sound("target", filter)]]),
      workletProcessorUrl: () => "/worklet.js",
    });
    await controller.connectGraph(
      "target",
      filter as unknown as AudioNode,
      new TestAudioNode(context) as unknown as AudioNode
    );
    const keyedDelay = compatibilityOnly();
    const failed = await controller.reconcile(
      "target",
      desiredEffects([keyedDelay])
    );
    expect(failed).toEqual({
      backend: "bypass",
      error: failure,
      ready: true,
      status: "failed",
    });

    controller.pauseSource("target");
    controller.resumeSource("target");
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(controller.getRuntimeOutcome("target")).toEqual(failed);
  });

  test("switches an active official graph to compatibility from one snapshot", async () => {
    const context = new TestAudioContext();
    const filter = new TestAudioNode(context);
    const runtime = createRuntime();
    const manager = createManager(context);
    const controller = new EffectsController({
      createOfficialRuntime: () => runtime,
      createWorkletManager: () => manager,
      notifyListeners: () => undefined,
      sounds: new Map([["target", sound("target", filter)]]),
      workletProcessorUrl: () => "/worklet.js",
    });
    const reverb = createDefaultEffectConfig("plateReverb", "reverb", 0);
    reverb.enabled = true;
    await controller.reconcile("target", {
      dryWet: 1,
      sidechainSoundId: null,
      tempo: 120,
      tree: [reverb],
    });
    await controller.connectGraph(
      "target",
      filter as unknown as AudioNode,
      new TestAudioNode(context) as unknown as AudioNode
    );
    const keyedDelay = compatibilityOnly();

    const outcome = await controller.reconcile("target", {
      dryWet: 1,
      sidechainSoundId: null,
      tempo: 120,
      tree: [keyedDelay],
    });

    expect(outcome).toEqual({
      backend: "compatibility",
      fallback: "unsupported-config:delay",
      ready: true,
      status: "ready",
    });
  });

  test("replaying an unchanged desired tree is idempotent", async () => {
    const context = new TestAudioContext();
    const filter = new TestAudioNode(context);
    const manager = createManager(context);
    const controller = new EffectsController({
      createWorkletManager: () => manager,
      notifyListeners: () => undefined,
      sounds: new Map([["target", sound("target", filter)]]),
      workletProcessorUrl: () => "/worklet.js",
    });
    const keyedDelay = compatibilityOnly();
    const desired: DesiredEffectsState = {
      dryWet: 1,
      sidechainSoundId: null,
      tempo: 120,
      tree: [keyedDelay],
    };
    await controller.reconcile("target", desired);
    await controller.connectGraph(
      "target",
      filter as unknown as AudioNode,
      new TestAudioNode(context) as unknown as AudioNode
    );

    const outcome = await controller.reconcile("target", desired);

    expect(outcome).toEqual({
      backend: "compatibility",
      fallback: "unsupported-config:delay",
      ready: true,
      status: "ready",
    });
    expect(controller.getRuntimeOutcome("target")).toEqual({
      backend: "compatibility",
      fallback: "unsupported-config:delay",
      ready: true,
      status: "ready",
    });
  });

  test("applies a shared tempo update to every compatibility sound", async () => {
    const context = new TestAudioContext();
    const firstFilter = new TestAudioNode(context);
    const secondFilter = new TestAudioNode(context);
    const firstManager = createManager(context);
    const secondManager = createManager(context);
    const managers = [firstManager, secondManager];
    const controller = new EffectsController({
      createWorkletManager: () => {
        const manager = managers.shift();
        if (!manager) {
          throw new Error("Unexpected compatibility manager request");
        }
        return manager;
      },
      notifyListeners: () => undefined,
      sounds: new Map([
        ["first", sound("first", firstFilter)],
        ["second", sound("second", secondFilter)],
      ]),
      workletProcessorUrl: () => "/worklet.js",
    });
    const keyedDelay = compatibilityOnly();
    await controller.reconcile("first", desiredEffects([keyedDelay]));
    await controller.reconcile("second", desiredEffects([keyedDelay]));
    await controller.connectGraph(
      "first",
      firstFilter as unknown as AudioNode,
      new TestAudioNode(context) as unknown as AudioNode
    );
    await controller.connectGraph(
      "second",
      secondFilter as unknown as AudioNode,
      new TestAudioNode(context) as unknown as AudioNode
    );
    const firstSetTempo = firstManager.setTempo as ReturnType<typeof mock>;
    const secondSetTempo = secondManager.setTempo as ReturnType<typeof mock>;
    firstSetTempo.mockClear();
    secondSetTempo.mockClear();

    await controller.reconcile(
      "first",
      desiredEffects([keyedDelay], { tempo: 140 })
    );
    await controller.reconcile(
      "second",
      desiredEffects([keyedDelay], { tempo: 140 })
    );

    expect(firstSetTempo).toHaveBeenCalledWith("first", 140);
    expect(secondSetTempo).toHaveBeenCalledWith("second", 140);
  });

  test("bypass invalidates a pending official connection before it can apply settings", async () => {
    const context = new TestAudioContext();
    const filter = new TestAudioNode(context);
    const runtime = createRuntime();
    const pending = Promise.withResolvers<boolean>();
    const started = Promise.withResolvers<void>();
    let owner: number | undefined;
    let appliedTempo = 120;
    runtime.connectSound.mockImplementation(
      async (_id, _source, _destination, generation, _channels, settings) => {
        owner = generation;
        started.resolve();
        await pending.promise;
        if (owner !== generation) {
          return false;
        }
        appliedTempo = settings?.tempo ?? 120;
        return true;
      }
    );
    runtime.deleteSound.mockImplementation(() => {
      owner = undefined;
    });
    const controller = new EffectsController({
      createOfficialRuntime: () => runtime,
      notifyListeners: () => undefined,
      sounds: new Map([["target", sound("target", filter)]]),
      workletProcessorUrl: () => "/worklet.js",
    });
    const reverb = createDefaultEffectConfig("plateReverb", "reverb", 0);
    reverb.enabled = true;
    await controller.reconcile(
      "target",
      desiredEffects([reverb], { tempo: 150 })
    );
    const connecting = controller.connectGraph(
      "target",
      filter as unknown as AudioNode,
      new TestAudioNode(context) as unknown as AudioNode
    );
    await started.promise;
    await controller.reconcile("target", desiredEffects([]));
    pending.resolve(true);
    await connecting;
    expect(appliedTempo).toBe(120);
  });

  test("bypass releases an updating official sound and its unused sidechain", async () => {
    const context = new TestAudioContext();
    const filter = new TestAudioNode(context);
    const keyFilter = new TestAudioNode(context);
    const runtime = createRuntime();
    const registered = new Set<string>();
    const pending = Promise.withResolvers<boolean>();
    const started = Promise.withResolvers<void>();
    runtime.connectSound.mockImplementation((id) => {
      registered.add(id);
      return Promise.resolve(true);
    });
    runtime.connectSidechainSource.mockImplementation((id) => {
      registered.add(id);
      return Promise.resolve(true);
    });
    runtime.deleteSound.mockImplementation((id: string) => {
      registered.delete(id);
    });
    const controller = new EffectsController({
      createOfficialRuntime: () => runtime,
      createWorkletManager: () => createManager(context),
      notifyListeners: () => undefined,
      sounds: new Map([
        ["target", sound("target", filter)],
        ["key", sound("key", keyFilter)],
      ]),
      workletProcessorUrl: () => "/worklet.js",
    });
    const destination = new TestAudioNode(context) as unknown as AudioNode;
    await controller.connectGraph(
      "key",
      keyFilter as unknown as AudioNode,
      destination
    );
    const keyed = {
      ...createDefaultEffectConfig("compressor", "comp", 0),
      enabled: true,
      sidechain: { channelId: "key" },
    };
    await controller.reconcile(
      "target",
      desiredEffects([keyed], { sidechainSoundId: "key" })
    );
    await controller.connectGraph(
      "target",
      filter as unknown as AudioNode,
      destination
    );
    expect(registered).toEqual(new Set(["target", "key"]));

    runtime.connectSound.mockImplementation(() => {
      started.resolve();
      return pending.promise;
    });
    const updating = controller.reconcile(
      "target",
      desiredEffects([keyed], { sidechainSoundId: "key", tempo: 150 })
    );
    await started.promise;
    await controller.reconcile(
      "target",
      desiredEffects([], { sidechainSoundId: "key" })
    );
    expect(registered.size).toBe(0);
    pending.resolve(false);
    await updating;

    const keyedDelay = compatibilityOnly();
    expect(
      await controller.reconcile("target", desiredEffects([keyedDelay]))
    ).toEqual({
      backend: "compatibility",
      fallback: "unsupported-config:delay",
      ready: true,
      status: "ready",
    });
  });

  test("stop cancels an in-flight official connection", async () => {
    const context = new TestAudioContext();
    const filter = new TestAudioNode(context);
    const runtime = createRuntime();
    let resolveConnection: ((connected: boolean) => void) | undefined;
    runtime.connectSound.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          resolveConnection = resolve;
        })
    );
    const controller = new EffectsController({
      createOfficialRuntime: () => runtime,
      createWorkletManager: () => createManager(context),
      notifyListeners: () => undefined,
      sounds: new Map([["target", sound("target", filter)]]),
      workletProcessorUrl: () => "/worklet.js",
    });
    const reverb = createDefaultEffectConfig("plateReverb", "reverb", 0);
    reverb.enabled = true;
    await controller.reconcile("target", desiredEffects([reverb]));
    const connecting = controller.connectGraph(
      "target",
      filter as unknown as AudioNode,
      new TestAudioNode(context) as unknown as AudioNode
    );
    await Promise.resolve();

    controller.stopSource("target");
    resolveConnection?.(true);
    await connecting;

    expect(runtime.deleteSound).toHaveBeenCalledTimes(1);
  });

  test("a stale rejected connection cannot delete its graph replacement", async () => {
    const context = new TestAudioContext();
    const originalFilter = new TestAudioNode(context);
    const replacementFilter = new TestAudioNode(context);
    const target = sound("target", originalFilter);
    const pendingConnections: {
      reject: (reason: unknown) => void;
      resolve: (connected: boolean) => void;
    }[] = [];
    const runtime = createRuntime();
    runtime.connectSound.mockImplementation(
      () =>
        new Promise<boolean>((resolve, reject) => {
          pendingConnections.push({ reject, resolve });
        })
    );
    const createWorkletManager = mock(() => createManager(context));
    const controller = new EffectsController({
      createOfficialRuntime: () => runtime,
      createWorkletManager,
      notifyListeners: () => undefined,
      sounds: new Map([["target", target]]),
      workletProcessorUrl: () => "/worklet.js",
    });
    const reverb = createDefaultEffectConfig("plateReverb", "reverb", 0);
    reverb.enabled = true;
    await controller.reconcile("target", desiredEffects([reverb]));
    const destination = new TestAudioNode(context);
    const originalConnection = controller.connectGraph(
      "target",
      originalFilter as unknown as AudioNode,
      destination as unknown as AudioNode
    );
    await Promise.resolve();

    target.nodes = { filter: replacementFilter } as never;
    const replacementConnection = controller.connectGraph(
      "target",
      replacementFilter as unknown as AudioNode,
      destination as unknown as AudioNode
    );
    await Promise.resolve();

    pendingConnections[1]?.resolve(true);
    await replacementConnection;
    pendingConnections[0]?.reject(new Error("stale connection failed"));
    await originalConnection;

    expect(runtime.deleteSound).not.toHaveBeenCalled();
    expect(runtime.connectSound).toHaveBeenNthCalledWith(
      2,
      "target",
      replacementFilter,
      expect.anything(),
      expect.any(Number),
      2,
      { dryWet: 1, effects: [reverb], tempo: 120 }
    );
    expect(controller.getRuntimeOutcome("target")).toEqual({
      backend: "official",
      ready: true,
      status: "ready",
    });
  });

  test("cleanup prevents an in-flight official connection from registering", async () => {
    const context = new TestAudioContext();
    const filter = new TestAudioNode(context);
    const runtime = createRuntime();
    let resolveConnection: ((connected: boolean) => void) | undefined;
    runtime.connectSound.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          resolveConnection = resolve;
        })
    );
    const createWorkletManager = mock(() => createManager(context));
    const controller = new EffectsController({
      createOfficialRuntime: () => runtime,
      createWorkletManager,
      notifyListeners: () => undefined,
      sounds: new Map([["target", sound("target", filter)]]),
      workletProcessorUrl: () => "/worklet.js",
    });
    const compressor = createDefaultEffectConfig("compressor", "compressor", 0);
    compressor.enabled = true;
    await controller.reconcile("target", desiredEffects([compressor]));
    const connecting = controller.connectGraph(
      "target",
      filter as unknown as AudioNode,
      new TestAudioNode(context) as unknown as AudioNode
    );
    await Promise.resolve();

    controller.cleanupSound("target");
    resolveConnection?.(true);
    await connecting;

    expect(runtime.deleteSound).toHaveBeenCalledTimes(1);
    expect(runtime.connectSidechainSource).not.toHaveBeenCalled();
    expect(createWorkletManager).not.toHaveBeenCalled();
  });

  test("keeps one owned graph while an effect edit supersedes runtime selection", async () => {
    const context = new TestAudioContext();
    const filter = new TestAudioNode(context);
    const runtime = createRuntime();
    const pendingConnections: ((connected: boolean) => void)[] = [];
    runtime.connectSound.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          pendingConnections.push(resolve);
        })
    );
    const controller = new EffectsController({
      createOfficialRuntime: () => runtime,
      createWorkletManager: () => createManager(context),
      notifyListeners: () => undefined,
      sounds: new Map([["target", sound("target", filter)]]),
      workletProcessorUrl: () => "/worklet.js",
    });
    const reverb = createDefaultEffectConfig("plateReverb", "reverb", 0);
    reverb.enabled = true;
    await controller.reconcile("target", desiredEffects([reverb]));
    const connecting = controller.connectGraph(
      "target",
      filter as unknown as AudioNode,
      new TestAudioNode(context) as unknown as AudioNode
    );
    await Promise.resolve();

    const updatedReverb = { ...reverb, decay: 0.7 };
    const reconciling = controller.reconcile(
      "target",
      desiredEffects([updatedReverb])
    );
    await Promise.resolve();
    pendingConnections[0]?.(true);

    expect(await connecting).toBe(true);
    expect(filter.connections).toHaveLength(1);

    pendingConnections[1]?.(true);
    await reconciling;

    expect(controller.getRuntimeOutcome("target")).toEqual({
      backend: "official",
      ready: true,
      status: "ready",
    });
  });
});
