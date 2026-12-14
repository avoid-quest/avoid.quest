import { describe, expect, test } from "bun:test";

import { createLocalMidiMappingPersistence } from "./local-midi-mapping-persistence";
import { createMidiControl } from "./midi-control";
import type { MidiBrowserAdapter } from "./midi-control";

const unsupportedBrowser: MidiBrowserAdapter = {
  cancelFrame: () => undefined,
  isSupported: () => false,
  now: () => 0,
  requestAccess: () => Promise.reject(new Error("unsupported")),
  requestFrame: () => 1,
  subscribePermission: () => () => undefined,
};

function withLocalStorage(
  storage: Partial<Pick<Storage, "getItem" | "setItem">>,
  run: () => void
) {
  const descriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    "localStorage"
  );
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: storage,
  });
  try {
    run();
  } finally {
    if (descriptor) {
      Object.defineProperty(globalThis, "localStorage", descriptor);
    } else {
      Reflect.deleteProperty(globalThis, "localStorage");
    }
  }
}

describe("createLocalMidiMappingPersistence", () => {
  test("returns no mappings when browser storage cannot be read", () => {
    withLocalStorage(
      {
        getItem() {
          throw new Error("Storage access denied");
        },
      },
      () => {
        expect(createLocalMidiMappingPersistence().read()).toBeNull();
      }
    );
  });

  test("keeps mapping updates working when browser storage cannot be written", () => {
    withLocalStorage(
      {
        getItem() {
          return null;
        },
        setItem() {
          throw new Error("Storage quota exceeded");
        },
      },
      () => {
        expect(() =>
          createLocalMidiMappingPersistence().write({
            state: { activePresetId: null, enabled: true, mappings: [] },
            version: 2,
          })
        ).not.toThrow();
      }
    );
  });

  test("reloads partial transform updates written through MidiControl", () => {
    let stored = JSON.stringify({
      state: {
        activePresetId: "custom",
        enabled: true,
        mappings: [
          {
            channel: 0,
            control: 7,
            targetId: "deck-a:volume",
            type: "cc",
          },
        ],
      },
      version: 2,
    });
    withLocalStorage(
      {
        getItem: () => stored,
        setItem: (_key, value) => {
          stored = value;
        },
      },
      () => {
        const persistence = createLocalMidiMappingPersistence();
        const control = createMidiControl({
          browser: unsupportedBrowser,
          persistence,
          staticActions: [],
        });
        control.change({
          patch: { invert: true },
          targetId: "deck-a:volume",
          type: "update-transform",
        });

        const reloaded = createMidiControl({
          browser: unsupportedBrowser,
          persistence,
          staticActions: [],
        }).getSnapshot();
        expect(reloaded.enabled).toBe(true);
        expect(
          reloaded.mappingsByTarget.get("deck-a:volume")?.transform
        ).toEqual({ curve: "linear", invert: true, max: 1, min: 0 });
      }
    );
  });

  test("loads stored version-one and version-two mappings as main did", () => {
    const load = (stored: unknown) => {
      let written: unknown;
      let loaded: unknown;
      withLocalStorage(
        {
          getItem: () => JSON.stringify(stored),
          setItem: (_key, value) => {
            written = JSON.parse(value);
          },
        },
        () => {
          const { enabled, mappings } = createMidiControl({
            browser: unsupportedBrowser,
            persistence: createLocalMidiMappingPersistence(),
            staticActions: [],
          }).getSnapshot();
          loaded = { enabled, mappings };
        }
      );
      return { loaded, written };
    };
    // Main's guard let an array through as a version-one mapping or a transform.
    const versionOne = load({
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
          [],
        ],
      },
      version: 1,
    });
    const versionTwo = load({
      state: {
        activePresetId: null,
        enabled: true,
        mappings: [
          {
            channel: 0,
            control: 3,
            targetId: "mixer:master-volume",
            transform: [],
            type: "cc",
          },
        ],
      },
      version: 2,
    });

    expect(versionOne.loaded).toEqual({
      enabled: true,
      mappings: [
        { channel: 0, control: 1, targetId: "deck-a:play-pause", type: "note" },
        {
          channel: 0,
          control: 3,
          targetId: "mixer:master-volume",
          transform: { invert: true },
          type: "cc",
        },
      ],
    });
    expect(versionOne.written).toMatchObject({ version: 2 });
    expect(versionTwo.loaded).toEqual({
      enabled: true,
      mappings: [
        {
          channel: 0,
          control: 3,
          targetId: "mixer:master-volume",
          transform: { curve: "linear", invert: false, max: 1, min: 0 },
          type: "cc",
        },
      ],
    });
  });

  test("starts with defaults when stored JSON has invalid MIDI state", () => {
    const invalidStates = [
      {},
      { state: {}, version: 2 },
      {
        state: {
          activePresetId: null,
          enabled: true,
          mappings: [{ channel: 0, control: 1, targetId: 42, type: "cc" }],
        },
        version: 2,
      },
      {
        state: {
          activePresetId: null,
          enabled: true,
          mappings: [
            {
              channel: 0,
              control: 1,
              targetId: "deck-a:volume",
              transform: {
                curve: "linear",
                invert: false,
                max: 1,
                min: "0",
              },
              type: "cc",
            },
          ],
        },
        version: 2,
      },
    ];
    for (const state of invalidStates) {
      withLocalStorage(
        {
          getItem() {
            return JSON.stringify(state);
          },
        },
        () => {
          const control = createMidiControl({
            browser: unsupportedBrowser,
            persistence: createLocalMidiMappingPersistence(),
            staticActions: [],
          });

          expect(control.getSnapshot().mappings).toEqual([]);
          expect(control.getSnapshot().enabled).toBe(false);
        }
      );
    }
  });
});
