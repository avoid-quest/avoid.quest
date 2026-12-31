import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import { getChangelogSeenAt } from "@/lib/changelog";
import { moduleOf } from "@/lib/test-values";

import { CHANGELOG_STORAGE_KEY } from "../const";
import {
  getSettings,
  initializeSettings,
  setPlayerMode,
  settingsCollection,
  shouldUseNativeSinglePlayback,
  updatePlayerSettings,
} from "./settings";

const SETTINGS_ID = "app-settings";

async function clearSettings() {
  await settingsCollection.stateWhenReady();
  for (const settingsId of [...settingsCollection.state.keys()]) {
    settingsCollection.delete(settingsId);
  }
}

beforeEach(clearSettings);
afterEach(clearSettings);

test.each([
  ["default", 0, true],
  ["default", 50, false],
  ["custom", 0, false],
] as const)(
  "Single on output %s with delay %s uses native playback: %s",
  (mainOutputId, mainDelayMs, native) => {
    const userAgent = spyOn(navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36"
    );
    settingsCollection.insert({
      audio: {
        cueOutputId: null,
        delay: { cueDelayMs: 0, mainDelayMs },
        mainOutputId,
      },
      id: SETTINGS_ID,
      player: { mode: "single", restoreStateOnLoad: true },
    });
    expect(shouldUseNativeSinglePlayback()).toBe(native);
    userAgent.mockRestore();
  }
);

test("a delay doesn't stop Single in Safari, which plays no station through Web Audio", () => {
  const userAgent = spyOn(navigator, "userAgent", "get").mockReturnValue(
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1"
  );
  try {
    const delay = { cueDelayMs: 0, mainDelayMs: 50 };
    expect(
      shouldUseNativeSinglePlayback({
        cueOutputId: null,
        delay,
        mainOutputId: "default",
      })
    ).toBe(true);
    expect(
      shouldUseNativeSinglePlayback({
        cueOutputId: null,
        delay,
        mainOutputId: "custom",
      })
    ).toBe(false);
  } finally {
    userAgent.mockRestore();
  }
});

describe("player mode", () => {
  test("accepts node alongside the existing modes", () => {
    settingsCollection.insert({
      id: SETTINGS_ID,
      player: { mode: "node", restoreStateOnLoad: true },
    });
    expect(getSettings()?.player.mode).toBe("node");

    setPlayerMode("dj");
    expect(getSettings()?.player.mode).toBe("dj");

    updatePlayerSettings(() => ({ mode: "node" }));
    expect(getSettings()?.player.mode).toBe("node");
  });

  test("refuses multiple, which Node replaced", () => {
    setPlayerMode("node");
    expect(() =>
      settingsCollection.update(SETTINGS_ID, (draft) => {
        Object.assign(draft.player, { mode: "multiple" });
      })
    ).toThrow();
    expect(getSettings()?.player.mode).toBe("node");
  });

  test("refuses an unknown mode", () => {
    setPlayerMode("single");
    expect(() =>
      settingsCollection.update(SETTINGS_ID, (draft) => {
        Object.assign(draft.player, { mode: "turntable" });
      })
    ).toThrow();
    expect(getSettings()?.player.mode).toBe("single");
  });
});

describe("damaged saved settings", () => {
  const storageKey = "radio-app-settings";
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const originalStorage = Object.getOwnPropertyDescriptor(
    globalThis,
    "localStorage"
  );
  let recoveredModule: typeof import("./settings") | undefined;
  let reloadCount = 0;
  let storage: Storage;

  beforeEach(() => {
    const data = new Map<string, string>();
    storage = {
      clear: () => data.clear(),
      getItem: (key) => data.get(key) ?? null,
      key: (index) => [...data.keys()][index] ?? null,
      get length() {
        return data.size;
      },
      removeItem: (key) => data.delete(key),
      setItem: (key, value) => {
        data.set(key, value);
      },
    };
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: storage,
    });
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: Object.assign(new EventTarget(), { localStorage: storage }),
    });
  });

  afterEach(async () => {
    await recoveredModule?.settingsCollection.cleanup();
    recoveredModule = undefined;
    for (const [key, descriptor] of [
      ["window", originalWindow],
      ["localStorage", originalStorage],
    ] as const) {
      if (descriptor) {
        Object.defineProperty(globalThis, key, descriptor);
      } else {
        Reflect.deleteProperty(globalThis, key);
      }
    }
  });

  async function reloadSettings() {
    reloadCount += 1;
    const reloaded = moduleOf<typeof import("./settings")>(
      await import(`./settings.ts?recovery-test=${reloadCount}`),
      "settingsCollection"
    );
    recoveredModule = reloaded;
    return reloaded;
  }

  test.each(["dj", "multiple"])(
    "recovers %s preferences beside a malformed entry",
    async (mode) => {
      const saved = {
        audio: { cueOutputId: "cue", mainOutputId: "speakers" },
        id: SETTINGS_ID,
        player: { mode, restoreStateOnLoad: false },
      };
      const raw = JSON.stringify({
        broken: null,
        "s:app-settings": { data: saved, versionKey: "v1" },
      });
      storage.setItem(storageKey, raw);
      const recovered = await reloadSettings();
      await recovered.initializeSettings();
      expect(storage.getItem(`${storageKey}:corrupt`)).toBe(raw);
      expect(recovered.getSettings()).toMatchObject({
        ...saved,
        player: { ...saved.player, mode: mode === "multiple" ? "node" : mode },
      });
    }
  );

  test.each([
    [{}, {}],
    [{ player: null }, {}],
    [{ player: "dj" }, {}],
    [{ player: { restoreStateOnLoad: false } }, { restoreStateOnLoad: false }],
    [{ player: { mode: "dj", restoreStateOnLoad: "no" } }, { mode: "dj" }],
    [{ player: { mode: 7 } }, {}],
  ])("opens with %j, and keeps the rest", async (damaged, player) => {
    const audio = { cueOutputId: "cue", mainOutputId: "speakers" };
    const raw = JSON.stringify({
      "s:app-settings": {
        data: { audio, id: SETTINGS_ID, ...damaged },
        versionKey: "v1",
      },
    });
    storage.setItem(storageKey, raw);
    const recovered = await reloadSettings();
    await recovered.initializeSettings();
    expect(recovered.getSettings()).toMatchObject({
      audio,
      player: { mode: "single", restoreStateOnLoad: true, ...player },
    });
    expect(storage.getItem(`${storageKey}:corrupt`)).toBe(raw);

    await recovered.settingsCollection
      .update(SETTINGS_ID, (draft) => {
        draft.player.mode = "node";
      })
      .when("settled");
    expect(JSON.parse(storage.getItem(storageKey) ?? "")).toMatchObject({
      "s:app-settings": { data: { audio, player: { mode: "node" } } },
    });
  });

  test("opens beside a row that isn't the settings", async () => {
    storage.setItem(
      storageKey,
      JSON.stringify({ "n:7": { data: { id: 7 }, versionKey: "v1" } })
    );
    const recovered = await reloadSettings();
    await recovered.initializeSettings();
    expect(recovered.getSettings()?.player.mode).toBe("single");
  });

  test("leaves out a speaker that can't be one", async () => {
    storage.setItem(
      storageKey,
      JSON.stringify({
        "s:app-settings": {
          data: {
            audio: { cueOutputId: "cue", mainOutputId: 7 },
            id: SETTINGS_ID,
            player: { mode: "dj", restoreStateOnLoad: false },
          },
          versionKey: "v1",
        },
      })
    );
    const { getSettings: read } = await reloadSettings();
    expect(read()).toMatchObject({
      audio: { cueOutputId: "cue", mainOutputId: "default" },
      player: { mode: "dj", restoreStateOnLoad: false },
    });
  });

  test.each(["{invalid", "[]", '{"bad":{"data":{"id":"invalid"}}}'])(
    "backs up %s before inserting defaults",
    async (raw) => {
      storage.setItem(storageKey, raw);
      const recovered = await reloadSettings();
      await recovered.initializeSettings();
      expect(storage.getItem(`${storageKey}:corrupt`)).toBe(raw);
      expect(recovered.getSettings()?.player.mode).toBe("single");
    }
  );

  test("inserts defaults when only rows other than the settings survive", async () => {
    const raw = JSON.stringify({
      broken: null,
      "s:other": {
        data: {
          id: "other",
          player: { mode: "dj", restoreStateOnLoad: false },
        },
        versionKey: "v1",
      },
    });
    storage.setItem(storageKey, raw);
    const recovered = await reloadSettings();
    await recovered.initializeSettings();
    expect(storage.getItem(`${storageKey}:corrupt`)).toBe(raw);
    expect(recovered.getSettings()?.player.mode).toBe("single");
    recovered.setPlayerMode("dj");
    expect(recovered.getSettings()?.player.mode).toBe("dj");
  });

  test("opens for this visit and keeps the original if its backup cannot be saved", async () => {
    const raw = "{invalid";
    storage.setItem(storageKey, raw);
    const setItem = storage.setItem.bind(storage);
    spyOn(storage, "setItem").mockImplementation((key, value) => {
      if (key.includes(":corrupt")) {
        throw new Error("Storage full");
      }
      setItem(key, value);
    });
    const recovered = await reloadSettings();
    await recovered.initializeSettings();
    recovered.setPlayerMode("dj");
    expect(recovered.getSettings()?.player.mode).toBe("dj");
    expect(storage.getItem(storageKey)).toBe(raw);
  });

  test.each(["acquisition", "read"])(
    "opens with default settings when storage %s is blocked",
    async (blocked) => {
      if (blocked === "acquisition") {
        const descriptor = {
          configurable: true,
          get: () => {
            throw new DOMException("Storage blocked", "SecurityError");
          },
        };
        Object.defineProperty(window, "localStorage", descriptor);
        Object.defineProperty(globalThis, "localStorage", descriptor);
      } else {
        spyOn(storage, "getItem").mockImplementation(() => {
          throw new DOMException("Storage blocked", "SecurityError");
        });
      }
      const recovered = await reloadSettings();
      await recovered.initializeSettings();
      expect(recovered.getSettings()?.player.mode).toBe("single");
      recovered.setPlayerMode("dj");
      expect(recovered.getSettings()?.player.mode).toBe("dj");
    }
  );

  test("keeps defaults in memory for the visit if they cannot be saved", async () => {
    const { getSettings: read, initializeSettings: initialize } =
      await reloadSettings();
    const write = spyOn(storage, "setItem").mockImplementation(() => {
      throw new Error("Storage full");
    });
    await initialize();
    expect(read()?.player).toEqual({
      mode: "single",
      restoreStateOnLoad: true,
    });
    write.mockRestore();
    recoveredModule?.setPlayerMode("dj");
    expect(read()?.player.mode).toBe("dj");
    expect(storage.getItem(storageKey)).toBeNull();
  });

  test("keeps recovered settings in memory if they cannot be saved", async () => {
    const saved = {
      id: SETTINGS_ID,
      player: { mode: "dj", restoreStateOnLoad: false },
    };
    const raw = JSON.stringify({
      broken: null,
      "s:app-settings": { data: saved, versionKey: "v1" },
    });
    storage.setItem(storageKey, raw);
    const recovered = await reloadSettings();
    const setItem = storage.setItem.bind(storage);
    spyOn(storage, "setItem").mockImplementation((key, value) => {
      if (key === storageKey) {
        throw new Error("Storage full");
      }
      setItem(key, value);
    });
    await recovered.initializeSettings();
    expect(storage.getItem(`${storageKey}:corrupt`)).toBe(raw);
    expect(storage.getItem(storageKey)).toBe(raw);
    expect(recovered.getSettings()).toMatchObject(saved);
  });

  test("follows another tab's settings while they can be saved", async () => {
    // Call the listeners directly: other files may leave a DOM Event behind.
    type StorageListener = (event: Partial<StorageEvent>) => void;
    const listeners = new Set<StorageListener>();
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        addEventListener: (_type: string, listener: StorageListener) =>
          listeners.add(listener),
        localStorage: storage,
        removeEventListener: (_type: string, listener: StorageListener) =>
          listeners.delete(listener),
      },
    });
    const recovered = await reloadSettings();
    await recovered.initializeSettings();
    const other = { id: SETTINGS_ID, player: { mode: "dj" } };
    storage.setItem(
      storageKey,
      JSON.stringify({ "s:app-settings": { data: other, versionKey: "v2" } })
    );
    for (const listener of listeners) {
      listener({ key: storageKey, storageArea: storage });
    }
    expect(recovered.getSettings()?.player.mode).toBe("dj");
  });
});

describe("changelog on first visit", () => {
  test("a new browser starts caught up; one with settings does not", async () => {
    const stored = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => stored.get(key) ?? null,
        setItem: (key: string, value: string) => stored.set(key, value),
      },
    });
    try {
      await initializeSettings();
      expect(getChangelogSeenAt(CHANGELOG_STORAGE_KEY)).toBeString();

      stored.clear();
      await initializeSettings();
      expect(getChangelogSeenAt(CHANGELOG_STORAGE_KEY)).toBeNull();
    } finally {
      Reflect.deleteProperty(globalThis, "localStorage");
    }
  });

  test("a new browser is marked at the newest entry, not its own clock", async () => {
    const newest = "2026-09-30T12:00:00.000Z";
    const stored = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => stored.get(key) ?? null,
        setItem: (key: string, value: string) => stored.set(key, value),
      },
    });
    Object.defineProperty(globalThis, "__CHANGELOG_NEWEST_DATE__", {
      configurable: true,
      value: newest,
    });
    try {
      await initializeSettings();
      expect(getChangelogSeenAt(CHANGELOG_STORAGE_KEY)).toBe(newest);
    } finally {
      Reflect.deleteProperty(globalThis, "localStorage");
      Reflect.deleteProperty(globalThis, "__CHANGELOG_NEWEST_DATE__");
    }
  });

  test("a reset keeps the mark it finds", async () => {
    const seenAt = "2026-01-01T00:00:00.000Z";
    const stored = new Map([[CHANGELOG_STORAGE_KEY, seenAt]]);
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => stored.get(key) ?? null,
        setItem: (key: string, value: string) => stored.set(key, value),
      },
    });
    try {
      await initializeSettings();
      expect(getChangelogSeenAt(CHANGELOG_STORAGE_KEY)).toBe(seenAt);
    } finally {
      Reflect.deleteProperty(globalThis, "localStorage");
    }
  });
});
