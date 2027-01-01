import {
  afterEach,
  beforeEach,
  describe,
  expect,
  setSystemTime,
  spyOn,
  test,
} from "bun:test";

import { wasSessionRadioEvicted } from "@/lib/collections/session-radios";
import { recordOf, moduleOf } from "@/lib/test-values";

import {
  addSessionRadio,
  getSessionRadios,
  isSessionRadio,
  removeSessionRadio,
  sessionRadiosCollection,
} from "./use-session-radios";

function createMemoryStorage(): Storage {
  const state = new Map<string, string>();

  return {
    clear() {
      state.clear();
    },
    getItem(key) {
      return state.get(key) ?? null;
    },
    key(index) {
      return [...state.keys()][index] ?? null;
    },
    get length() {
      return state.size;
    },
    removeItem(key) {
      state.delete(key);
    },
    setItem(key, value) {
      state.set(key, value);
    },
  };
}

if (typeof sessionStorage === "undefined") {
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: createMemoryStorage(),
  });
}

async function resetSessionRadios() {
  await sessionRadiosCollection.stateWhenReady();

  for (const radioId of [...sessionRadiosCollection.state.keys()]) {
    sessionRadiosCollection.delete(radioId);
  }
  sessionStorage.clear();
}

beforeEach(async () => {
  await resetSessionRadios();
});

afterEach(async () => {
  setSystemTime();
  await resetSessionRadios();
});

describe("session radios", () => {
  test("recognizes Radio Garden and Radio Browser temporary station IDs", () => {
    expect(
      isSessionRadio({ id: "rg_station", name: "Garden", streamUrl: "x" })
    ).toBe(true);
    expect(
      isSessionRadio({ id: "rb_station", name: "Browser", streamUrl: "x" })
    ).toBe(true);
    expect(isSessionRadio({ id: "saved", name: "Saved", streamUrl: "x" })).toBe(
      false
    );
  });

  test("stores session radios in newest-first order without duplicates and evicts old entries", async () => {
    await sessionRadiosCollection.stateWhenReady();

    for (let index = 0; index < 21; index += 1) {
      addSessionRadio({
        id: `rg_${index}`,
        name: `Session ${index}`,
        streamUrl: `https://radio.example/${index}.mp3`,
      });
    }
    addSessionRadio({
      id: "rg_20",
      name: "Session 20 duplicate",
      streamUrl: "https://radio.example/20-duplicate.mp3",
    });

    const radios = getSessionRadios();

    expect(radios).toHaveLength(20);
    expect(radios[0]?.id).toBe("rg_20");
    expect(radios[0]?.name).toBe("Session 20 duplicate");
    expect(radios[0]?.streamUrl).toBe("https://radio.example/20-duplicate.mp3");
    expect(radios.at(-1)?.id).toBe("rg_1");
    expect(radios.some((radio) => radio.id === "rg_0")).toBe(false);
  });

  test("keeps only the newest eviction tombstones", async () => {
    await sessionRadiosCollection.stateWhenReady();

    for (let index = 0; index < 140; index += 1) {
      addSessionRadio({
        id: `rg_${index}`,
        name: `Session ${index}`,
        streamUrl: `https://radio.example/${index}.mp3`,
      });
    }

    // 120 were evicted; the oldest 20 tombstones are forgotten.
    expect(wasSessionRadioEvicted("rg_19")).toBe(false);
    expect(wasSessionRadioEvicted("rg_20")).toBe(true);
    expect(wasSessionRadioEvicted("rg_119")).toBe(true);
    expect(wasSessionRadioEvicted("rg_120")).toBe(false);
  });

  test("still adds a radio when the eviction tombstones can't be stored", async () => {
    await sessionRadiosCollection.stateWhenReady();
    const setItem = sessionStorage.setItem.bind(sessionStorage);
    const warn = spyOn(console, "warn").mockImplementation(() => undefined);
    const write = spyOn(sessionStorage, "setItem").mockImplementation(
      (key, value) => {
        if (key === "radio-session-radios-evicted") {
          throw new Error("QuotaExceededError");
        }
        setItem(key, value);
      }
    );

    try {
      for (let index = 0; index < 21; index += 1) {
        addSessionRadio({
          id: `rg_${index}`,
          name: `Session ${index}`,
          streamUrl: `https://radio.example/${index}.mp3`,
        });
      }
    } finally {
      write.mockRestore();
      warn.mockRestore();
    }

    expect(getSessionRadios()[0]?.id).toBe("rg_20");
    expect(getSessionRadios()).toHaveLength(20);
  });

  test("keeps Session stations in memory when sessionStorage reads throw", async () => {
    // A whole object: assigning getItem on a DOM Storage stores an item.
    const blocked = createMemoryStorage();
    blocked.getItem = () => {
      throw new DOMException("Storage blocked", "SecurityError");
    };
    const original = Object.getOwnPropertyDescriptor(
      globalThis,
      "sessionStorage"
    );
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      value: blocked,
    });

    try {
      // A fresh module: the failed read keeps this one in memory.
      const freshModule = "../collections/session-radios.ts?reads-blocked";
      const fresh = moduleOf<typeof import("../collections/session-radios")>(
        await import(freshModule),
        "addSessionRadio"
      );
      await fresh.sessionRadiosCollection.stateWhenReady();
      fresh.addSessionRadio({
        id: "rg_blocked",
        name: "Blocked",
        streamUrl: "https://radio.example/blocked.mp3",
      });
      expect(fresh.getSessionRadios().map((radio) => radio.id)).toEqual([
        "rg_blocked",
      ]);
      expect(blocked.length).toBe(0);
    } finally {
      if (original) {
        Object.defineProperty(globalThis, "sessionStorage", original);
      }
    }
  });

  test("refreshes a Radio Browser session record when its resolved stream changes", async () => {
    await sessionRadiosCollection.stateWhenReady();

    addSessionRadio({
      id: "rb_station",
      name: "Station",
      streamUrl: "https://radio.example/old.mp3",
    });
    addSessionRadio({
      id: "rb_station",
      name: "Station",
      streamUrl: "https://radio.example/new.mp3",
    });

    expect(getSessionRadios()).toEqual([
      {
        id: "rb_station",
        name: "Station",
        streamUrl: "https://radio.example/new.mp3",
      },
    ]);
  });

  test("removes a session radio from the session-backed collection", async () => {
    await sessionRadiosCollection.stateWhenReady();

    addSessionRadio({
      id: "rg_keep",
      name: "Keep",
      streamUrl: "https://radio.example/keep.mp3",
    });
    addSessionRadio({
      id: "rg_remove",
      name: "Remove",
      streamUrl: "https://radio.example/remove.mp3",
    });

    removeSessionRadio("rg_remove");

    expect(getSessionRadios().map((radio) => radio.id)).toEqual(["rg_keep"]);
  });

  test("persists session radios to the session storage collection backend", async () => {
    await sessionRadiosCollection.stateWhenReady();

    addSessionRadio({
      id: "rg_restore",
      name: "Restore",
      streamFormat: "hls",
      streamUrl: "https://radio.example/restore.mp3",
    });

    const stored = recordOf(sessionStorage.getItem("radio-session-radios"));

    expect(stored).toHaveProperty(["s:rg_restore", "data", "name"], "Restore");
    expect(stored).toHaveProperty(
      ["s:rg_restore", "data", "streamFormat"],
      "hls"
    );
  });

  test("restores legacy session radios from the previous session storage shape", async () => {
    await sessionRadiosCollection.stateWhenReady();

    sessionStorage.setItem(
      "radio-session-radios",
      JSON.stringify({
        state: {
          radios: [
            {
              id: "rg_legacy",
              name: "Legacy",
              streamUrl: "https://radio.example/legacy.mp3",
            },
          ],
        },
        version: 0,
      })
    );
    const sync = sessionRadiosCollection.config.sync as {
      manualTrigger?: () => void;
    };
    sync.manualTrigger?.();

    expect(getSessionRadios().map((radio) => radio.id)).toEqual(["rg_legacy"]);
  });

  test("a saved station that doesn't read as one leaves the others on the list", async () => {
    await sessionRadiosCollection.stateWhenReady();

    const good = {
      addedAt: 1,
      id: "rb_good",
      name: "Good",
      streamUrl: "https://radio.example/good.mp3",
    };
    const saved = JSON.stringify({
      "s:rb_bad": { data: { addedAt: 2, id: "rb_bad" }, versionKey: "v" },
      "s:rb_good": { data: good, versionKey: "v" },
    });
    sessionStorage.setItem("radio-session-radios", saved);

    const sync = sessionRadiosCollection.config.sync as {
      manualTrigger?: () => void;
    };
    sync.manualTrigger?.();

    expect(getSessionRadios().map((radio) => radio.id)).toEqual(["rb_good"]);
    expect(sessionStorage.getItem("radio-session-radios")).toBe(saved);
  });

  test("adds new session radios ahead of restored records", async () => {
    const now = Date.parse("2026-10-23T12:00:00Z");
    setSystemTime(now);
    await sessionRadiosCollection.stateWhenReady();

    sessionStorage.setItem(
      "radio-session-radios",
      JSON.stringify({
        "s:rg_restored": {
          data: {
            addedAt: now + 60_000,
            id: "rg_restored",
            name: "Restored",
            streamUrl: "https://radio.example/restored.mp3",
          },
          versionKey: "restored",
        },
      })
    );
    const sync = sessionRadiosCollection.config.sync as {
      manualTrigger?: () => void;
    };
    sync.manualTrigger?.();

    addSessionRadio({
      id: "rg_new",
      name: "New",
      streamUrl: "https://radio.example/new.mp3",
    });

    expect(getSessionRadios().map((radio) => radio.id)).toEqual([
      "rg_new",
      "rg_restored",
    ]);
  });
});
