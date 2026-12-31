import { expect, jest, spyOn, test } from "bun:test";

import { loadTheRest } from "./later";
import { getMidiControl } from "./midi";
import { MIDI_STORAGE_KEY } from "./midi/storage-key";

/** A page that has nothing to do only when `idle` says so. */
async function inPage(
  run: (page: EventTarget, idle: (() => void)[]) => Promise<void>
) {
  jest.useFakeTimers();
  const known = Reflect.getOwnPropertyDescriptor(globalThis, "window");
  const idle: (() => void)[] = [];
  const page = Object.assign(new EventTarget(), {
    requestIdleCallback: (then: () => void) => idle.push(then),
  });
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: page,
  });
  try {
    await run(page, idle);
  } finally {
    jest.useRealTimers();
    if (known) {
      Object.defineProperty(globalThis, "window", known);
    } else {
      Reflect.deleteProperty(globalThis, "window");
    }
  }
}
const settle = () => jest.advanceTimersByTimeAsync(0);

test("the rest comes one after another, and what fails comes once the network is back", () =>
  inPage(async (page, idle) => {
    let isOffline = true;
    const asked: string[] = [];
    let finish: () => void = () => undefined;
    const all = loadTheRest([
      () => {
        asked.push("one");
        return new Promise<void>((resolve) => {
          finish = resolve;
        });
      },
      () => {
        asked.push("two");
        return isOffline
          ? Promise.reject(new Error("offline"))
          : Promise.resolve();
      },
      () => {
        asked.push("three");
        return Promise.resolve();
      },
    ]);
    expect(asked).toEqual([]);
    idle.shift()?.();
    await settle();
    expect(asked).toEqual(["one"]);
    expect(idle).toHaveLength(0);
    finish();
    await settle();
    idle.shift()?.();
    await settle();
    expect(asked).toEqual(["one", "two"]);
    idle.shift()?.();
    await settle();
    expect(asked).toEqual(["one", "two", "three"]);
    expect(idle).toHaveLength(0);
    isOffline = false;
    page.dispatchEvent(new Event("online"));
    await settle();
    idle.shift()?.();
    await all;
    expect(asked).toEqual(["one", "two", "three", "two"]);
  }));

test.each([
  ["a controller can move things once the app is there", '{"state":{}}', 1],
  ["who has no controller loads nothing for one", null, 0],
])("%s", (_, saved, starts) =>
  inPage(async (page) => {
    // This one never has anything to do.
    Object.assign(page, { requestIdleCallback: (then: () => void) => then() });
    const start = spyOn(getMidiControl(), "start").mockReturnValue(undefined);
    const known = Reflect.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => (key === MIDI_STORAGE_KEY ? saved : null),
      },
    });
    try {
      const all = loadTheRest();
      expect(start).not.toHaveBeenCalled();
      await all;
      expect(start).toHaveBeenCalledTimes(starts);
    } finally {
      start.mockRestore();
      if (known) {
        Object.defineProperty(globalThis, "localStorage", known);
      } else {
        Reflect.deleteProperty(globalThis, "localStorage");
      }
    }
  })
);
