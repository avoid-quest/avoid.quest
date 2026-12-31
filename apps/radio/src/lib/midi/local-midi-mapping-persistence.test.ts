import { describe, expect, test } from "bun:test";

import { createLocalMidiMappingPersistence } from "./local-midi-mapping-persistence";
import { createMidiControl } from "./midi-control.fixture";
import type { MidiBrowserAdapter } from "./midi-control.fixture";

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

const visit = () =>
  createMidiControl({
    browser: unsupportedBrowser,
    persistence: createLocalMidiMappingPersistence(),
    staticActions: [],
  }).getSnapshot();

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

  test("keeps what a control sends", () => {
    const mappings = (["signed", "offset", "press", undefined] as const).map(
      (sends, control) => ({
        channel: 0,
        control,
        sends,
        targetId: `deck-a:effect:${control}:mix`,
        type: "cc" as const,
      })
    );
    const stored = JSON.stringify({
      state: { activePresetId: null, enabled: true, mappings },
      version: 2,
    });
    withLocalStorage({ getItem: () => stored }, () => {
      expect(
        createLocalMidiMappingPersistence().read()?.state.mappings
      ).toEqual(mappings);
    });
  });

  test("keeps the old mappings that can be read when one of them is damaged", () => {
    let stored = JSON.stringify({
      state: {
        activePresetId: null,
        enabled: true,
        mappings: [
          { actionId: "crossfader", channel: 0, control: 1, type: "cc" },
          { actionId: "master-volume", channel: 0, control: 2, type: "wheel" },
        ],
      },
      version: 1,
    });
    withLocalStorage(
      {
        getItem: () => stored,
        setItem: (_key, value) => {
          stored = value;
        },
      },
      () => {
        const kept = [
          { channel: 0, control: 1, targetId: "mixer:crossfader", type: "cc" },
        ];
        expect(visit().mappings).toMatchObject(kept);
        expect(visit().mappings).toMatchObject(kept);
        expect(visit().enabled).toBe(true);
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
            sends: "offset",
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
        expect(reloaded.mappings[0]?.sends).toBe("offset");
      }
    );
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
              sends: "sideways",
              targetId: "deck-a:volume",
              type: "cc",
            },
          ],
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
