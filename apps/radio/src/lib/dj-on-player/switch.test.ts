import { expect, test } from "bun:test";

/** Each page asks once, so each case is a page of its own. */
async function pageAt(search: string, kept: Record<string, string> = {}) {
  const store = new Map(Object.entries(kept));
  const names = ["localStorage", "location", "sessionStorage"] as const;
  const before = names.map(
    (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const
  );
  Object.defineProperties(globalThis, {
    // What stays in a browser for good. Nothing of the switch may.
    localStorage: {
      configurable: true,
      get: () => {
        throw new Error("The switch must not outlive its tab.");
      },
    },
    location: { configurable: true, value: { search } },
    sessionStorage: {
      configurable: true,
      value: {
        getItem: (key: string) => store.get(key) ?? null,
        removeItem: (key: string) => store.delete(key),
        setItem: (key: string, value: string) => store.set(key, value),
      },
    },
  });
  try {
    const { isDjOnPlayer } = (await import(
      `./switch.ts?${search}${JSON.stringify(kept)}`
    )) as typeof import("./switch");
    return { isOn: isDjOnPlayer(), kept: Object.fromEntries(store) };
  } finally {
    for (const [name, descriptor] of before) {
      if (descriptor) {
        Object.defineProperty(globalThis, name, descriptor);
      } else {
        Reflect.deleteProperty(globalThis, name);
      }
    }
  }
}

test("nobody gets kit's player who didn't ask for it", async () => {
  expect(await pageAt("")).toEqual({ isOn: false, kept: {} });
  expect((await pageAt("?engine=other")).isOn).toBe(false);
});

test("a tab that asked for it keeps it until it asks for Radio's own", async () => {
  const { isOn, kept } = await pageAt("?engine=kit");
  expect(isOn).toBe(true);
  expect((await pageAt("", kept)).isOn).toBe(true);
  expect(await pageAt("?engine=radio", kept)).toEqual({
    isOn: false,
    kept: {},
  });
});
