import { expect, spyOn, test } from "bun:test";

import { loadTheRest } from "./later";
import { getMidiControl } from "./midi";

/** A page that has nothing to do only when `idle` says so. */
async function inPage(
  run: (page: EventTarget, idle: (() => void)[]) => Promise<void>
) {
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
    if (known) {
      Object.defineProperty(globalThis, "window", known);
    } else {
      Reflect.deleteProperty(globalThis, "window");
    }
  }
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("the rest comes one after another, and what fails comes once the network is back", () =>
  inPage(async (page, idle) => {
    let isOffline = true;
    const asked: string[] = [];
    let finish = () => undefined as void;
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

test("a controller can move things once the app is there", () =>
  inPage(async (_page, idle) => {
    const start = spyOn(getMidiControl(), "start").mockReturnValue(undefined);
    try {
      const all = loadTheRest();
      expect(start).not.toHaveBeenCalled();
      const next = setInterval(() => idle.shift()?.(), 1);
      await all;
      clearInterval(next);
      expect(start).toHaveBeenCalledTimes(1);
    } finally {
      start.mockRestore();
    }
  }));
