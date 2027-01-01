import { describe, expect, mock, spyOn, test } from "bun:test";

import { offEffect } from "@/lib/audio/effects/effects.fixture";
import type { DjDeckChange } from "@/lib/dj-deck";
import type { DeckRecord, MixerRecord } from "@/lib/hooks/use-dj-state";
import { standIn } from "@/lib/test-values";

import { createEffectMidiActions } from "./effect-actions.fixture";
import { createMidiControl } from "./midi-control.fixture";
import type {
  MidiBrowserAccess,
  MidiBrowserAdapter,
  MidiBrowserInput,
  MidiControlChange,
  MidiMappingPersistence,
  PersistedMidiControl,
} from "./midi-control.fixture";
import { subscribeModulationMidi } from "./modulation-input";
import { createStaticMidiActions } from "./static-actions";
import type { MidiAction, MidiMapping, MidiTransform } from "./types";

const mapping: MidiMapping = {
  channel: 0,
  control: 7,
  targetId: "deck-a:volume",
  type: "cc",
};

test("MIDI learn publishes a held note's release to Node modulation", async () => {
  const browser = new FakeBrowser();
  const control = createMidiControl({
    browser,
    persistence: new MemoryPersistence({
      state: { activePresetId: null, enabled: true, mappings: [] },
      version: 2,
    }),
    staticActions: [],
  });
  const received: number[][] = [];
  const unsubscribe = subscribeModulationMidi((bytes) =>
    received.push([...bytes])
  );
  try {
    control.activateNode();
    await control.connect();
    browser.emit([0x90, 60, 100]);
    control.change({ targetId: "deck-a:volume", type: "start-learn" });
    browser.emit([0x80, 60, 0]);
    expect(received).toEqual([[255], [0x90, 60, 100], [0x80, 60, 0]]);
    expect(control.getSnapshot().learningTarget).toBeNull();
    expect(control.getSnapshot().mappings[0]).toMatchObject({
      control: 60,
      type: "note",
    });
  } finally {
    unsubscribe();
    control.cleanup();
  }
});

/** The actions of two decks and a mixer that keep what they are set to. */
function createDecks(start: { volume?: number }): MidiAction[] {
  const deck = Object.assign(start, {
    channelFilter: 0,
    effectsDryWet: 1,
    pan: 0,
    speed: 1,
    volume: start.volume ?? 1,
  });
  const mixer = { crossfadePosition: 0.5, headphoneVolume: 1, masterVolume: 1 };
  const change = (input: DjDeckChange) => {
    switch (input.type) {
      case "volume": {
        deck.volume = input.volume;
        break;
      }
      case "speed": {
        deck.speed = input.speed;
        break;
      }
      case "pan": {
        deck.pan = input.pan;
        break;
      }
      case "channel-filter": {
        deck.channelFilter = input.value;
        break;
      }
      case "effects-dry-wet": {
        deck.effectsDryWet = input.value;
        break;
      }
      default: {
        break;
      }
    }
  };
  return createStaticMidiActions({
    decks: { deck: () => ({ change, load: mock(), transport: mock() }) },
    getDeck: () => standIn<DeckRecord>(deck),
    getMixer: () => standIn<MixerRecord>(mixer),
    setCrossfadePosition: (value) => {
      mixer.crossfadePosition = value;
    },
    setHeadphoneVolume: (value) => {
      mixer.headphoneVolume = value;
    },
    setMasterVolume: (value) => {
      mixer.masterVolume = value;
    },
  });
}

class MemoryPersistence implements MidiMappingPersistence {
  value: PersistedMidiControl | null;

  constructor(value: PersistedMidiControl | null = null) {
    this.value = value;
  }

  read(): PersistedMidiControl | null {
    return this.value;
  }

  write(value: PersistedMidiControl): void {
    this.value = value;
  }
}

const unsupportedBrowser: MidiBrowserAdapter = {
  cancelFrame: () => undefined,
  isSupported: () => false,
  now: () => 100,
  requestAccess: () => Promise.reject(new Error("unsupported")),
  requestFrame: () => 1,
  subscribePermission: () => () => undefined,
};

class FakeBrowser implements MidiBrowserAdapter {
  private deviceState: "connected" | "disconnected" = "connected";
  private frame: (() => void) | null = null;
  private readonly messageListeners = new Set<(data: Uint8Array) => void>();
  private readonly permissionListeners = new Set<
    (permission: "denied" | "granted" | "prompt") => void
  >();
  private readonly stateListeners = new Set<() => void>();
  time = 100;

  private readonly input: MidiBrowserInput;

  constructor() {
    const browser = this;
    this.input = {
      get device() {
        return {
          id: "input-1",
          manufacturer: "Test",
          name: "Test MIDI",
          state: browser.deviceState,
          type: "input" as const,
        };
      },
      subscribe: (listener) => {
        this.messageListeners.add(listener);
        return () => this.messageListeners.delete(listener);
      },
    };
  }

  private readonly access: MidiBrowserAccess = {
    inputs: () => [this.input],
    subscribeStateChange: (listener) => {
      this.stateListeners.add(listener);
      return () => this.stateListeners.delete(listener);
    },
  };

  cancelFrame(): void {
    this.frame = null;
  }

  emit(data: number[]): void {
    for (const listener of this.messageListeners) {
      listener(Uint8Array.from(data));
    }
  }

  flushFrame(): void {
    const { frame } = this;
    this.frame = null;
    frame?.();
  }

  /** The first move goes out at once; the second waits for its turn. */
  moveTwice(): void {
    this.emit([0xb0, 7, 64]);
    this.emit([0xb0, 7, 127]);
  }

  /** Lets a move that waits have its turn. */
  passTurn(): void {
    this.time += 100;
    this.flushFrame();
  }

  get messageListenerCount(): number {
    return this.messageListeners.size;
  }

  get hasPendingFrame(): boolean {
    return this.frame !== null;
  }

  get stateListenerCount(): number {
    return this.stateListeners.size;
  }

  isSupported(): boolean {
    return true;
  }

  now(): number {
    return this.time;
  }

  requestAccess(): Promise<MidiBrowserAccess> {
    return Promise.resolve(this.access);
  }

  requestFrame(dispatch: () => void): number {
    this.frame = dispatch;
    return 1;
  }

  subscribePermission(
    listener: (permission: "denied" | "granted" | "prompt") => void
  ): () => void {
    this.permissionListeners.add(listener);
    return () => this.permissionListeners.delete(listener);
  }

  setDeviceState(state: "connected" | "disconnected"): void {
    this.deviceState = state;
    for (const listener of this.stateListeners) {
      listener();
    }
  }

  setPermission(permission: "denied" | "granted" | "prompt"): void {
    for (const listener of this.permissionListeners) {
      listener(permission);
    }
  }
}

class DeferredMidiAccess implements MidiBrowserAccess {
  private readonly deviceState: "connected" | "disconnected" = "connected";
  private readonly messageListeners = new Set<(data: Uint8Array) => void>();
  private readonly stateListeners = new Set<() => void>();
  private readonly input: MidiBrowserInput;

  constructor(id: string) {
    const access = this;
    this.input = {
      get device() {
        return {
          id,
          manufacturer: "Test",
          name: id,
          state: access.deviceState,
          type: "input" as const,
        };
      },
      subscribe: (listener) => {
        this.messageListeners.add(listener);
        return () => this.messageListeners.delete(listener);
      },
    };
  }

  get messageListenerCount(): number {
    return this.messageListeners.size;
  }

  get stateListenerCount(): number {
    return this.stateListeners.size;
  }

  inputs(): readonly MidiBrowserInput[] {
    return [this.input];
  }

  subscribeStateChange(listener: () => void): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }
}

class DeferredBrowser implements MidiBrowserAdapter {
  private readonly accessResolvers: ((access: MidiBrowserAccess) => void)[] =
    [];

  cancelFrame(): void {
    // The deferred adapter never schedules animation frames.
  }

  isSupported(): boolean {
    return true;
  }

  now(): number {
    return 100;
  }

  requestAccess(): Promise<MidiBrowserAccess> {
    const { promise, resolve } = Promise.withResolvers<MidiBrowserAccess>();
    this.accessResolvers.push(resolve);
    return promise;
  }

  requestFrame(): number {
    return 1;
  }

  resolveAccess(index: number, access: MidiBrowserAccess): void {
    const resolve = this.accessResolvers[index];
    if (!resolve) {
      throw new Error(`Missing MIDI access request ${index}`);
    }
    resolve(access);
  }

  subscribePermission(): () => void {
    return () => undefined;
  }
}

describe("MidiControl", () => {
  test("synchronizes mapping transforms with target lookup and persistence", () => {
    const persistence = new MemoryPersistence({
      state: { activePresetId: "custom", enabled: true, mappings: [mapping] },
      version: 2,
    });
    const control = createMidiControl({
      browser: unsupportedBrowser,
      persistence,
      staticActions: [],
    });

    control.change({
      patch: { invert: true },
      targetId: mapping.targetId,
      type: "update-transform",
    });

    const updated = control
      .getSnapshot()
      .mappingsByTarget.get(mapping.targetId);
    expect(updated?.transform?.invert).toBe(true);
    if (!updated) {
      throw new Error("Expected the mapping transform to be updated");
    }
    expect(persistence.value?.state.mappings).toEqual([updated]);
    expect(persistence.value?.state.activePresetId).toBe("custom");
  });

  test("applies mapping transforms at the active DJ dispatch boundary", async () => {
    const normalized = 64 / 127;
    const cases: {
      expected: number;
      transform?: MidiTransform;
    }[] = [
      { expected: normalized },
      {
        expected: 1 - normalized,
        transform: { curve: "linear", invert: true, max: 1, min: 0 },
      },
      {
        expected: 0.2 + normalized * 0.6,
        transform: { curve: "linear", invert: false, max: 0.8, min: 0.2 },
      },
      {
        expected: Math.log1p(normalized * (Math.E - 1)),
        transform: { curve: "log", invert: false, max: 1, min: 0 },
      },
      {
        expected: (Math.exp(normalized) - 1) / (Math.E - 1),
        transform: { curve: "exp", invert: false, max: 1, min: 0 },
      },
    ];

    await Promise.all(
      cases.map(async (testCase) => {
        const browser = new FakeBrowser();
        const values: number[] = [];
        const action: MidiAction = {
          dispatch: (value) => values.push(value),
          group: "deck-a",
          label: "Volume",
          targetId: mapping.targetId,
          type: "continuous",
        };
        const control = createMidiControl({
          browser,
          persistence: new MemoryPersistence({
            state: {
              activePresetId: null,
              enabled: true,
              mappings: [{ ...mapping, transform: testCase.transform }],
            },
            version: 2,
          }),
          staticActions: [action],
        });

        control.activateDj();
        await control.connect();
        browser.emit([0xb0, 7, 64]);
        browser.flushFrame();

        expect(values[0]).toBeCloseTo(testCase.expected, 10);
      })
    );
  });

  test("learn mode replaces a target mapping and persists it", async () => {
    const browser = new FakeBrowser();
    const persistence = new MemoryPersistence({
      state: { activePresetId: "preset", enabled: false, mappings: [mapping] },
      version: 2,
    });
    const control = createMidiControl({
      browser,
      persistence,
      staticActions: [],
    });

    control.change({ targetId: mapping.targetId, type: "start-learn" });
    await control.connect();
    browser.emit([0xb0, 9, 90]);

    expect(control.getSnapshot().learningTarget).toBeNull();
    expect(control.getSnapshot().mappings).toEqual([
      { ...mapping, control: 9 },
    ]);
    expect(persistence.value?.state).toEqual({
      activePresetId: null,
      enabled: false,
      mappings: [{ ...mapping, control: 9 }],
    });
  });

  test("a held pad on a knob falls back to 0 when it is let go", async () => {
    const browser = new FakeBrowser();
    const values: number[] = [];
    const control = createMidiControl({
      browser,
      persistence: new MemoryPersistence({
        state: {
          activePresetId: null,
          enabled: true,
          mappings: [{ ...mapping, control: 60, type: "note" }],
        },
        version: 2,
      }),
      staticActions: [
        {
          dispatch: (value) => values.push(value),
          group: "deck-a",
          label: "Volume",
          targetId: mapping.targetId,
          type: "continuous",
        },
      ],
    });
    control.activateDj();
    await control.connect();
    browser.emit([0x90, 60, 127]);
    browser.time += 100;
    browser.emit([0x80, 60, 64]);
    expect(values).toEqual([1, 0]);
  });

  test("Node mappings stop with Node mode, and a cancelled learn takes no control", async () => {
    const browser = new FakeBrowser();
    const dispatch = mock((_value: number) => undefined);
    const targetId = "node:lp:frequency";
    const control = createMidiControl({
      browser,
      persistence: new MemoryPersistence({
        state: {
          activePresetId: null,
          enabled: true,
          mappings: [{ ...mapping, targetId }],
        },
        version: 2,
      }),
      staticActions: [
        {
          dispatch,
          group: "Filter",
          label: "Cut",
          targetId,
          type: "continuous",
        },
      ],
    });
    const leaveNode = control.activateNode();
    await control.connect();
    control.change({ targetId, type: "start-learn" });
    control.change({ type: "stop-learn" });
    browser.moveTwice();
    leaveNode();
    browser.passTurn();
    browser.emit([0xb0, 7, 1]);
    expect(dispatch.mock.calls).toEqual([[64 / 127]]);
    expect(control.getSnapshot().mappings).toEqual([{ ...mapping, targetId }]);
  });

  test("an action that arrives after its mapping decides whether it is a button", async () => {
    const browser = new FakeBrowser();
    const dispatch = mock((_value: number) => undefined);
    const control = createMidiControl({
      browser,
      persistence: new MemoryPersistence({
        state: {
          activePresetId: null,
          enabled: true,
          mappings: [{ ...mapping, control: 60, type: "note" }],
        },
        version: 2,
      }),
      staticActions: [],
    });
    control.activateDj();
    await control.connect();
    control.bindActions().update([
      {
        dispatch,
        group: "deck-a",
        label: "Play",
        targetId: mapping.targetId,
        type: "button",
      },
    ]);
    browser.emit([0x90, 60, 127]);
    browser.time += 100;
    browser.emit([0x80, 60, 64]);
    expect(dispatch.mock.calls).toEqual([[1]]);
  });

  test("suppresses disabled dispatch and resumes with retained mappings", async () => {
    const browser = new FakeBrowser();
    const values: number[] = [];
    const persistence = new MemoryPersistence({
      state: { activePresetId: null, enabled: false, mappings: [mapping] },
      version: 2,
    });
    const control = createMidiControl({
      browser,
      persistence,
      staticActions: [
        {
          dispatch: (value) => values.push(value),
          group: "deck-a",
          label: "Volume",
          targetId: mapping.targetId,
          type: "continuous",
        },
      ],
    });

    control.activateDj();
    await control.connect();
    browser.emit([0xb0, 7, 32]);
    browser.flushFrame();
    control.change({ enabled: true, type: "set-enabled" });
    browser.emit([0xb0, 7, 96]);
    browser.flushFrame();

    expect(values).toEqual([96 / 127]);
    expect(control.getSnapshot().mappings).toEqual([mapping]);
    expect(persistence.value?.state.enabled).toBe(true);
  });

  test("revokes queued dispatch when MIDI or DJ ownership deactivates", async () => {
    const setup = async () => {
      const browser = new FakeBrowser();
      const dispatch = mock((_value: number) => undefined);
      const control = createMidiControl({
        browser,
        persistence: new MemoryPersistence({
          state: { activePresetId: null, enabled: true, mappings: [mapping] },
          version: 2,
        }),
        staticActions: [
          {
            dispatch,
            group: "deck-a",
            label: "Volume",
            targetId: mapping.targetId,
            type: "continuous",
          },
        ],
      });
      const deactivate = control.activateDj();
      await control.connect();
      browser.moveTwice();
      return { browser, control, deactivate, dispatch };
    };

    const disabled = await setup();
    disabled.control.change({ enabled: false, type: "set-enabled" });
    disabled.browser.passTurn();
    expect(disabled.browser.hasPendingFrame).toBe(false);
    expect(disabled.dispatch.mock.calls).toEqual([[64 / 127]]);
    expect(disabled.control.getSnapshot().mappings).toEqual([mapping]);

    const deactivated = await setup();
    deactivated.deactivate();
    deactivated.browser.passTurn();
    expect(deactivated.browser.hasPendingFrame).toBe(false);
    expect(deactivated.dispatch.mock.calls).toEqual([[64 / 127]]);
    expect(deactivated.control.getSnapshot().mappings).toEqual([mapping]);
  });

  test("cancels a queued move when its mapping changes", async () => {
    const transactions: MidiControlChange[] = [
      {
        patch: { invert: true },
        targetId: mapping.targetId,
        type: "update-transform",
      },
      { targetId: mapping.targetId, type: "remove-mapping" },
      { type: "clear-mappings" },
    ];

    await Promise.all(
      transactions.map(async (transaction) => {
        const browser = new FakeBrowser();
        const dispatch = mock((_value: number) => undefined);
        const control = createMidiControl({
          browser,
          persistence: new MemoryPersistence({
            state: { activePresetId: null, enabled: true, mappings: [mapping] },
            version: 2,
          }),
          staticActions: [
            {
              dispatch,
              group: "deck-a",
              label: "Volume",
              targetId: mapping.targetId,
              type: "continuous",
            },
          ],
        });
        control.activateDj();
        await control.connect();
        browser.moveTwice();

        control.change(transaction);

        browser.passTurn();
        expect(browser.hasPendingFrame).toBe(false);
        expect(dispatch.mock.calls).toEqual([[64 / 127]]);
      })
    );

    const browser = new FakeBrowser();
    const dispatch = mock((_value: number) => undefined);
    const control = createMidiControl({
      browser,
      persistence: new MemoryPersistence({
        state: { activePresetId: null, enabled: true, mappings: [mapping] },
        version: 2,
      }),
      staticActions: [
        {
          dispatch,
          group: "deck-a",
          label: "Volume",
          targetId: mapping.targetId,
          type: "continuous",
        },
      ],
    });
    control.activateDj();
    await control.connect();
    // This preset has the same knob on the same target, so its move still counts.
    browser.moveTwice();
    control.change({ presetId: "generic-2-deck", type: "load-preset" });
    browser.passTurn();
    expect(dispatch.mock.calls).toEqual([[64 / 127], [1]]);

    dispatch.mockClear();
    browser.time += 100;
    browser.moveTwice();
    control.change({ targetId: mapping.targetId, type: "start-learn" });
    browser.emit([0xb0, 9, 90]);

    browser.passTurn();
    expect(browser.hasPendingFrame).toBe(false);
    expect(dispatch.mock.calls).toEqual([[64 / 127]]);
  });

  test("reattaches once when a MIDI input reconnects", async () => {
    const browser = new FakeBrowser();
    const values: number[] = [];
    const control = createMidiControl({
      browser,
      persistence: new MemoryPersistence({
        state: { activePresetId: null, enabled: true, mappings: [mapping] },
        version: 2,
      }),
      staticActions: [
        {
          dispatch: (value) => values.push(value),
          group: "deck-a",
          label: "Volume",
          targetId: mapping.targetId,
          type: "continuous",
        },
      ],
    });

    control.activateDj();
    await control.connect();
    browser.setDeviceState("disconnected");
    expect(control.getSnapshot().devices[0]?.state).toBe("disconnected");
    browser.setDeviceState("connected");
    browser.setDeviceState("connected");
    browser.emit([0xb0, 7, 127]);
    browser.flushFrame();

    expect(control.getSnapshot().devices[0]?.state).toBe("connected");
    expect(values).toEqual([1]);
  });

  test("keeps reconnect observation after an idempotent connect replay", async () => {
    const browser = new FakeBrowser();
    const control = createMidiControl({
      browser,
      persistence: new MemoryPersistence(),
      staticActions: [],
    });

    await control.connect();
    await control.connect();
    browser.setDeviceState("disconnected");

    expect(control.getSnapshot().devices[0]?.state).toBe("disconnected");
    expect(browser.messageListenerCount).toBe(0);
    browser.setDeviceState("connected");
    expect(browser.messageListenerCount).toBe(1);
    expect(browser.stateListenerCount).toBe(1);
  });

  test("a refresh lets go of the old access and listens through a new one", async () => {
    const browser = new DeferredBrowser();
    const before = new DeferredMidiAccess("before");
    const after = new DeferredMidiAccess("after");
    const control = createMidiControl({
      browser,
      persistence: new MemoryPersistence(),
      staticActions: [],
    });
    const connecting = control.connect();
    browser.resolveAccess(0, before);
    await connecting;
    expect(before.messageListenerCount).toBe(1);

    const refreshing = control.connect();
    expect(before.messageListenerCount).toBe(0);
    expect(before.stateListenerCount).toBe(0);
    browser.resolveAccess(1, after);
    await refreshing;
    expect(after.messageListenerCount).toBe(1);
    expect(control.getSnapshot()).toMatchObject({
      devices: [{ id: "after" }],
      status: "connected",
    });
  });

  test("dispatches static actions through DJ Deck and composite mixer commands", async () => {
    const browser = new FakeBrowser();
    const transport = mock(() => Promise.resolve());
    const change = mock(() => undefined);
    let persistedHeadphoneVolume = 1;
    let runtimeHeadphoneVolume = 1;
    const setHeadphoneVolume = mock((volume: number) => {
      persistedHeadphoneVolume = volume;
      runtimeHeadphoneVolume = volume;
    });
    const staticActions = createStaticMidiActions({
      decks: {
        deck: () => ({ change, load: mock(), transport }),
      },
      setCrossfadePosition: mock(),
      setHeadphoneVolume,
      setMasterVolume: mock(),
    });
    const control = createMidiControl({
      browser,
      persistence: new MemoryPersistence({
        state: {
          activePresetId: null,
          enabled: true,
          mappings: [
            {
              channel: 0,
              control: 11,
              targetId: "deck-a:play-pause",
              type: "note",
            },
            {
              channel: 0,
              control: 12,
              targetId: "mixer:headphone-volume",
              type: "cc",
            },
          ],
        },
        version: 2,
      }),
      staticActions,
    });

    control.activateDj();
    await control.connect();
    browser.emit([0x90, 11, 127]);
    browser.emit([0xb0, 12, 64]);
    browser.flushFrame();

    expect(transport).toHaveBeenCalledWith({ type: "toggle" });
    expect(setHeadphoneVolume).toHaveBeenCalledWith(64 / 127);
    expect(runtimeHeadphoneVolume).toBe(64 / 127);
    expect(persistedHeadphoneVolume).toBe(64 / 127);
    expect(change).not.toHaveBeenCalled();
  });

  test("a fader moves a deck once it meets its volume, and shows where it stands until then", async () => {
    const browser = new FakeBrowser();
    const deck = { volume: 0.8 };
    const control = createMidiControl({
      browser,
      persistence: new MemoryPersistence({
        state: { activePresetId: null, enabled: true, mappings: [mapping] },
        version: 2,
      }),
      staticActions: createDecks(deck),
    });
    control.activateDj();
    await control.connect();
    const all = mock(() => undefined);
    const own = mock(() => undefined);
    control.subscribe(all);
    control.subscribeTarget(mapping.targetId, own);
    const seen: unknown[] = [];
    for (const place of [19, 60, 110, 40]) {
      browser.time += 34;
      browser.emit([0xb0, 7, place]);
      const { ghostValue } = control.getTargetSnapshot(mapping.targetId);
      seen.push([deck.volume, ghostValue]);
    }
    expect(seen).toEqual([
      [0.8, 19 / 127],
      [0.8, 60 / 127],
      [110 / 127, undefined],
      [40 / 127, undefined],
    ]);
    expect(own).toHaveBeenCalledTimes(3);
    expect(all).not.toHaveBeenCalled();
  });

  test("an endless knob is learned, saved, and moves a deck after a reload", async () => {
    const browser = new FakeBrowser();
    const deck = { volume: 0.5 };
    const persistence = new MemoryPersistence();
    const options = {
      browser,
      persistence,
      staticActions: createDecks(deck),
    };
    const control = createMidiControl(options);
    control.change({ enabled: true, type: "set-enabled" });
    await control.connect();
    control.change({ targetId: mapping.targetId, type: "start-learn" });
    for (const step of [65, 65, 65, 63]) {
      browser.emit([0xb0, 7, step]);
    }
    const learned = [{ ...mapping, sends: "offset" as const }];
    expect(persistence.value?.state.mappings).toEqual(learned);
    control.cleanup();

    const reloaded = createMidiControl(options);
    reloaded.activateDj();
    await reloaded.connect();
    browser.emit([0xb0, 7, 67]);
    expect(deck.volume).toBeCloseTo(0.5 + 3 / 127);
  });

  test("a button that sends a control is heard at its first press after a reload", async () => {
    const browser = new FakeBrowser();
    const deck = { volume: 0.5 };
    const persistence = new MemoryPersistence();
    const options = {
      browser,
      persistence,
      staticActions: createDecks(deck),
    };
    const control = createMidiControl(options);
    control.change({ enabled: true, type: "set-enabled" });
    await control.connect();
    control.change({ targetId: mapping.targetId, type: "start-learn" });
    browser.emit([0xb0, 7, 127]);
    browser.emit([0xb0, 7, 0]);
    expect(persistence.value?.state.mappings).toEqual([
      { ...mapping, sends: "press" },
    ]);
    control.cleanup();

    const reloaded = createMidiControl(options);
    reloaded.activateDj();
    await reloaded.connect();
    browser.emit([0xb0, 7, 127]);
    expect(deck.volume).toBe(1);
  });

  test("every deck and mixer knob reads back where it was put", () => {
    for (const { dispatch, knob, targetId, type } of createDecks({})) {
      for (const travel of type === "continuous" ? [0, 0.3, 1] : []) {
        dispatch(travel);
        const place = knob?.mapping.x(knob.now() ?? Number.NaN);
        expect([targetId, place?.toFixed(9)]).toEqual([
          targetId,
          travel.toFixed(9),
        ]);
      }
    }
  });

  test("resolves the current DJ Deck handle for every static dispatch", async () => {
    const browser = new FakeBrowser();
    const firstTransport = mock(() => Promise.resolve());
    const replacementTransport = mock(() => Promise.resolve());
    const firstDeck = {
      change: mock(),
      load: mock(),
      transport: firstTransport,
    };
    const replacementDeck = {
      change: mock(),
      load: mock(),
      transport: replacementTransport,
    };
    let currentDeck = firstDeck;
    const staticActions = createStaticMidiActions({
      decks: {
        deck: () => currentDeck,
      },
      setCrossfadePosition: mock(),
      setHeadphoneVolume: mock(),
      setMasterVolume: mock(),
    });
    const control = createMidiControl({
      browser,
      persistence: new MemoryPersistence({
        state: {
          activePresetId: null,
          enabled: true,
          mappings: [
            {
              channel: 0,
              control: 11,
              targetId: "deck-a:play-pause",
              type: "note",
            },
          ],
        },
        version: 2,
      }),
      staticActions,
    });

    control.activateDj();
    await control.connect();
    browser.emit([0x90, 11, 127]);
    currentDeck = replacementDeck;
    browser.time = 151;
    browser.emit([0x90, 11, 127]);

    expect(firstTransport).toHaveBeenCalledTimes(1);
    expect(replacementTransport).toHaveBeenCalledTimes(1);
  });

  test("a mapping saved while a knob had another name follows it, once the effect is there", () => {
    const savedOn = (control: number, targetId: string) => ({
      channel: 0,
      control,
      targetId,
      type: "cc" as const,
    });
    const persistence = new MemoryPersistence({
      state: {
        activePresetId: null,
        enabled: true,
        mappings: [
          savedOn(1, "deck-a:effect:eq:midBellFrequency"),
          savedOn(2, "deck-a:effect:eq:dryWet"),
          savedOn(3, "deck-b:effect:eq:midBellFrequency"),
          // Learned again under the new name: that one counts.
          savedOn(4, "deck-a:effect:eq:lowPassQ"),
          savedOn(5, "deck-a:effect:eq:lowPass.q"),
        ],
      },
      version: 2,
    });
    const control = createMidiControl({
      browser: unsupportedBrowser,
      persistence,
      staticActions: [],
    });
    const targets = () =>
      control.getSnapshot().mappings.map(({ targetId }) => targetId);
    const saved = targets();
    const binding = control.bindActions();
    expect(targets()).toEqual(saved);

    binding.update(
      createEffectMidiActions({
        change: () => undefined,
        deckId: "deck-a",
        tree: [offEffect("Revamp", "eq")],
      })
    );
    const followed = ["deck-a:effect:eq:midBell.frequency", ...saved.slice(1)];
    expect(targets()).toEqual(followed);

    // It is saved as it was, for a tab with an older release and a step back to one.
    control.change({ enabled: false, type: "set-enabled" });
    expect(persistence.value?.state.mappings).toEqual([
      savedOn(1, "deck-a:effect:eq:midBellFrequency"),
      savedOn(2, "deck-a:effect:eq:dryWet"),
      savedOn(3, "deck-b:effect:eq:midBellFrequency"),
      savedOn(5, "deck-a:effect:eq:lowPassQ"),
    ]);
  });

  test("filters note-off and contact bounce for button actions", async () => {
    const browser = new FakeBrowser();
    const dispatch = mock(() => undefined);
    const control = createMidiControl({
      browser,
      persistence: new MemoryPersistence({
        state: {
          activePresetId: null,
          enabled: true,
          mappings: [
            {
              channel: 0,
              control: 11,
              targetId: "deck-a:play-pause",
              type: "note",
            },
          ],
        },
        version: 2,
      }),
      staticActions: [
        {
          dispatch,
          group: "deck-a",
          label: "Play/Pause",
          targetId: "deck-a:play-pause",
          type: "button",
        },
      ],
    });

    control.activateDj();
    await control.connect();
    browser.emit([0x90, 11, 127]);
    browser.time = 110;
    browser.emit([0x90, 11, 127]);
    browser.emit([0x80, 11, 127]);
    browser.time = 151;
    browser.emit([0x90, 11, 127]);

    expect(dispatch).toHaveBeenCalledTimes(2);
  });

  test("cleans up listeners and pending dispatch idempotently", async () => {
    const browser = new FakeBrowser();
    const dispatch = mock((_value: number) => undefined);
    const control = createMidiControl({
      browser,
      persistence: new MemoryPersistence({
        state: { activePresetId: null, enabled: true, mappings: [mapping] },
        version: 2,
      }),
      staticActions: [
        {
          dispatch,
          group: "deck-a",
          label: "Volume",
          targetId: mapping.targetId,
          type: "continuous",
        },
      ],
    });

    control.activateDj();
    await control.connect();
    browser.moveTwice();
    control.cleanup();
    control.cleanup();
    browser.passTurn();
    browser.emit([0xb0, 7, 64]);

    expect(dispatch.mock.calls).toEqual([[64 / 127]]);
    expect(browser.messageListenerCount).toBe(0);
    expect(browser.stateListenerCount).toBe(0);
    expect(control.getSnapshot().devices).toEqual([]);
    expect(control.getSnapshot().djActive).toBe(false);
  });

  test("discards deferred MIDI access that settles after cleanup", async () => {
    const browser = new DeferredBrowser();
    const staleAccess = new DeferredMidiAccess("stale-input");
    const control = createMidiControl({
      browser,
      persistence: new MemoryPersistence(),
      staticActions: [],
    });
    const pending = control.connect();

    control.cleanup();
    const cleanedSnapshot = control.getSnapshot();
    browser.resolveAccess(0, staleAccess);
    await pending;

    expect(control.getSnapshot()).toBe(cleanedSnapshot);
    expect(control.getSnapshot().status).toBe("prompt");
    expect(control.getSnapshot().devices).toEqual([]);
    expect(staleAccess.messageListenerCount).toBe(0);
    expect(staleAccess.stateListenerCount).toBe(0);
  });

  test("keeps a newer MIDI connection when an older request settles", async () => {
    const browser = new DeferredBrowser();
    const staleAccess = new DeferredMidiAccess("stale-input");
    const currentAccess = new DeferredMidiAccess("current-input");
    const control = createMidiControl({
      browser,
      persistence: new MemoryPersistence(),
      staticActions: [],
    });
    const staleConnect = control.connect();
    control.cleanup();
    const currentConnect = control.connect();

    browser.resolveAccess(1, currentAccess);
    await currentConnect;
    browser.resolveAccess(0, staleAccess);
    await staleConnect;

    expect(control.getSnapshot().status).toBe("connected");
    expect(control.getSnapshot().devices.map((device) => device.id)).toEqual([
      "current-input",
    ]);
    expect(staleAccess.messageListenerCount).toBe(0);
    expect(staleAccess.stateListenerCount).toBe(0);
    expect(currentAccess.messageListenerCount).toBe(1);
    expect(currentAccess.stateListenerCount).toBe(1);

    control.cleanup();
    expect(currentAccess.messageListenerCount).toBe(0);
    expect(currentAccess.stateListenerCount).toBe(0);
  });

  test("applies preset, removal, learn cancellation, and clear as mapping transactions", () => {
    const persistence = new MemoryPersistence();
    const control = createMidiControl({
      browser: unsupportedBrowser,
      persistence,
      staticActions: [],
    });

    control.change({ presetId: "generic-2-deck", type: "load-preset" });
    expect(control.getSnapshot().activePresetId).toBe("generic-2-deck");
    expect(control.getSnapshot().mappings.length).toBeGreaterThan(0);

    control.change({ targetId: "deck-a:volume", type: "remove-mapping" });
    expect(control.getSnapshot().mappingsByTarget.has("deck-a:volume")).toBe(
      false
    );
    expect(control.getSnapshot().activePresetId).toBeNull();

    control.change({ targetId: "deck-a:volume", type: "start-learn" });
    control.change({ type: "stop-learn" });
    expect(control.getSnapshot().learningTarget).toBeNull();

    control.change({ type: "clear-mappings" });
    expect(control.getSnapshot().mappings).toEqual([]);
    expect(persistence.value?.state.mappings).toEqual([]);
  });

  test("learning keeps other saved mappings, even two on one control", async () => {
    const pan = { ...mapping, control: 30, targetId: "deck-a:pan" };
    const crossfader = { ...pan, targetId: "mixer:crossfader" };
    const persistence = new MemoryPersistence({
      state: {
        activePresetId: null,
        enabled: true,
        mappings: [pan, crossfader, mapping],
      },
      version: 2,
    });
    const browser = new FakeBrowser();
    const control = createMidiControl({
      browser,
      persistence,
      staticActions: [],
    });
    control.activateDj();
    await control.connect();
    control.change({ targetId: "mixer:master-volume", type: "start-learn" });
    browser.emit([0xb0, 40, 30]);
    control.change({ targetId: mapping.targetId, type: "start-learn" });
    browser.emit([0xb0, 40, 30]);

    const kept = [pan, crossfader, { ...mapping, control: 40 }];
    expect(control.getSnapshot().mappings).toEqual(kept);
    expect(persistence.value?.state.mappings).toEqual(kept);
  });

  test("migrates version-one action IDs before exposing mappings", () => {
    const persistence = new MemoryPersistence(
      standIn<PersistedMidiControl>({
        state: {
          activePresetId: null,
          enabled: true,
          mappings: [
            { actionId: "deck-a:play", channel: 0, control: 1, type: "note" },
            { actionId: "deck-a:pause", channel: 0, control: 2, type: "note" },
            {
              actionId: "master-volume",
              channel: 0,
              control: 3,
              transform: { invert: true },
              type: "cc",
            },
          ],
        },
        version: 1,
      })
    );

    const control = createMidiControl({
      browser: unsupportedBrowser,
      persistence,
      staticActions: [],
    });

    expect(control.getSnapshot().mappings).toEqual([
      {
        channel: 0,
        control: 1,
        targetId: "deck-a:play-pause",
        type: "note",
      },
      {
        channel: 0,
        control: 3,
        targetId: "mixer:master-volume",
        transform: { curve: "linear", invert: true, max: 1, min: 0 },
        type: "cc",
      },
    ]);
    expect(persistence.value?.version).toBe(2);
  });

  test("starts without mappings when version-one storage has a malformed mapping list", () => {
    const control = createMidiControl({
      browser: unsupportedBrowser,
      persistence: new MemoryPersistence(
        standIn<PersistedMidiControl>({
          state: { activePresetId: null, enabled: true, mappings: {} },
          version: 1,
        })
      ),
      staticActions: [],
    });

    expect(control.getSnapshot().mappings).toEqual([]);
  });

  test("owns permission observation for its application lifetime", () => {
    const browser = new FakeBrowser();
    const control = createMidiControl({
      browser,
      persistence: new MemoryPersistence(),
      staticActions: [],
    });

    control.start();
    browser.setPermission("granted");
    expect(control.getSnapshot().status).toBe("granted");

    control.cleanup();
    browser.setPermission("denied");
    expect(control.getSnapshot().status).toBe("prompt");
  });

  test.each([
    {
      asks: 1,
      enabled: true,
      permission: "granted",
      what: "connects by itself",
    },
    { asks: 0, enabled: false, permission: "granted", what: "stays off" },
    { asks: 0, enabled: true, permission: "prompt", what: "waits to be asked" },
  ] as const)(
    "after a reload $what (on: $enabled, permission: $permission)",
    async ({ asks, enabled, permission }) => {
      const browser = new FakeBrowser();
      const requestAccess = spyOn(browser, "requestAccess");
      const control = createMidiControl({
        browser,
        persistence: new MemoryPersistence({
          state: { activePresetId: null, enabled, mappings: [mapping] },
          version: 2,
        }),
        staticActions: [],
      });
      control.start();
      browser.setPermission(permission);
      await Promise.resolve();
      await Promise.resolve();
      expect(requestAccess).toHaveBeenCalledTimes(asks);
      expect(control.getSnapshot().status).toBe(
        asks > 0 ? "connected" : permission
      );
    }
  );

  test("connects once when the person allows it", async () => {
    const browser = new FakeBrowser();
    const requestAccess = spyOn(browser, "requestAccess");
    const control = createMidiControl({
      browser,
      persistence: new MemoryPersistence({
        state: { activePresetId: null, enabled: true, mappings: [] },
        version: 2,
      }),
      staticActions: [],
    });
    control.start();
    const connecting = control.connect();
    browser.setPermission("granted");
    expect(await connecting).toMatchObject({ status: "connected" });
    expect(requestAccess).toHaveBeenCalledTimes(1);
  });

  test("coalesces continuous controls to the existing thirty-fps policy", async () => {
    const browser = new FakeBrowser();
    const values: number[] = [];
    const control = createMidiControl({
      browser,
      persistence: new MemoryPersistence({
        state: { activePresetId: null, enabled: true, mappings: [mapping] },
        version: 2,
      }),
      staticActions: [
        {
          dispatch: (value) => values.push(value),
          group: "deck-a",
          label: "Volume",
          targetId: mapping.targetId,
          type: "continuous",
        },
      ],
    });

    control.activateDj();
    await control.connect();
    browser.emit([0xb0, 7, 32]);
    browser.flushFrame();
    browser.time = 110;
    browser.emit([0xb0, 7, 64]);
    browser.flushFrame();
    expect(values).toEqual([32 / 127]);

    browser.time = 134;
    browser.flushFrame();
    expect(values).toEqual([32 / 127, 64 / 127]);
  });
});
