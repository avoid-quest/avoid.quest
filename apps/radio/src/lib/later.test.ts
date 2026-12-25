import { expect, test } from "bun:test";

import { loadTheRest } from "./later";

test("the rest comes one after another, and what fails keeps nothing else away", async () => {
  const known = Reflect.getOwnPropertyDescriptor(globalThis, "window");
  // Each time the page has nothing to do.
  const idle: (() => void)[] = [];
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { requestIdleCallback: (then: () => void) => idle.push(then) },
  });
  try {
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
        return Promise.reject(new Error("offline"));
      },
      () => {
        asked.push("three");
        return Promise.resolve();
      },
    ]);
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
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
    await all;
    expect(asked).toEqual(["one", "two", "three"]);
  } finally {
    if (known) {
      Object.defineProperty(globalThis, "window", known);
    } else {
      Reflect.deleteProperty(globalThis, "window");
    }
  }
});
