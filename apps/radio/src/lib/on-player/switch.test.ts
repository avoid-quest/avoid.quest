import { expect, test } from "bun:test";

const CHROME =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/161.0.0.0 Safari/537.36";
const SAFARI =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.2 Safari/605.1.15";
const FIREFOX =
  "Mozilla/5.0 (X11; Linux x86_64; rv:150.0) Gecko/20100101 Firefox/150.0";

/** Each page asks once, so each case is a page of its own. */
async function pageAt(
  search: string,
  {
    isFull = false,
    kept = {},
    userAgent = CHROME,
  }: {
    isFull?: boolean;
    kept?: Record<string, string>;
    userAgent?: string;
  } = {}
) {
  const store = new Map(Object.entries(kept));
  const names = [
    "localStorage",
    "location",
    "navigator",
    "sessionStorage",
  ] as const;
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
    navigator: { configurable: true, value: { userAgent } },
    sessionStorage: {
      configurable: true,
      value: {
        getItem: (key: string) => store.get(key) ?? null,
        removeItem: (key: string) => store.delete(key),
        setItem: (key: string, value: string) => {
          if (isFull) {
            throw new DOMException("It is full.", "QuotaExceededError");
          }
          store.set(key, value);
        },
      },
    },
  });
  try {
    const { isOnPlayer } = (await import(
      `./switch.ts?${JSON.stringify([search, kept, isFull, userAgent])}`
    )) as typeof import("./switch");
    return { isOn: isOnPlayer(), kept: Object.fromEntries(store) };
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

test("every browser has the new engine", async () => {
  for (const userAgent of [CHROME, FIREFOX, SAFARI]) {
    expect(await pageAt("", { userAgent })).toEqual({ isOn: true, kept: {} });
  }
});

test("a tab keeps the engine it asked for", async () => {
  const own = await pageAt("?engine=radio");
  expect(own.isOn).toBe(false);
  expect((await pageAt("", own)).isOn).toBe(false);
  const { isOn, kept } = await pageAt("?engine=kit", own);
  expect(isOn).toBe(true);
  expect((await pageAt("", { kept })).isOn).toBe(true);
  expect((await pageAt("?engine=other")).isOn).toBe(true);
});

test("the decks a tab keeps go where Radio's own engine saves newer ones", async () => {
  const kept = { "radio-dj-desk": "{}", "radio-engine": "kit" };
  expect((await pageAt("", { kept })).kept).toEqual(kept);
  expect((await pageAt("?engine=radio", { kept })).kept).toEqual({
    "radio-engine": "radio",
  });
});

test("without room to keep it, it counts for the page that asked", async () => {
  expect(await pageAt("?engine=radio", { isFull: true })).toEqual({
    isOn: false,
    kept: {},
  });
});
