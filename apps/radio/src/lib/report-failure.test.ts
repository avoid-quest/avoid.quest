import { afterEach, beforeEach, expect, test } from "bun:test";

import { openSentry } from "@avoid.quest/error/sent-events";

import { createRowStorage } from "./collections/stored-rows";
import { createFirstReports, reportFailureOf } from "./report-failure";

let sentry: ReturnType<typeof openSentry>;
const storages = ["localStorage", "sessionStorage"] as const;

/** What a browser gives a page, which can be full. */
function openStorage(isFull = false) {
  const saved = new Map<string, string>();
  return {
    getItem: (key: string) => saved.get(key) ?? null,
    removeItem: (key: string) => saved.delete(key),
    setItem: (key: string, value: string) => {
      if (isFull) {
        throw new DOMException("It is full", "QuotaExceededError");
      }
      saved.set(key, value);
    },
  };
}
const give = (name: (typeof storages)[number], value: unknown) =>
  Object.defineProperty(globalThis, name, { configurable: true, value });

const before = storages.map((name) =>
  Object.getOwnPropertyDescriptor(globalThis, name)
);
beforeEach(() => {
  sentry = openSentry();
});
afterEach(async () => {
  for (const [index, name] of storages.entries()) {
    const descriptor = before[index];
    if (descriptor) {
      Object.defineProperty(globalThis, name, descriptor);
    } else {
      Reflect.deleteProperty(globalThis, name);
    }
  }
  await sentry.finish();
});

test("damaged rows are told once and without what is in them", async () => {
  const damaged = '{"s:a":{"data":{"name":"My secret station"';
  for (let reads = 0; reads < 3; reads += 1) {
    const storage = createRowStorage(
      {
        ...openStorage(),
        getItem: (key) => (key === "told-rows" ? damaged : null),
      },
      () => "a"
    );
    expect(storage.getItem("told-rows")).toBeNull();
  }
  const { events, text } = await sentry.finish();
  expect(events).toHaveLength(1);
  expect(events[0]?.tags).toMatchObject({
    operation: "readSavedRows",
    rows: "told-rows",
  });
  expect(events[0]?.exception?.values?.[0]).toMatchObject({
    type: "SyntaxError",
    value: "readSavedRows failed",
  });
  expect(text).not.toMatch(/secret/iu);
});

test.each([
  ["with room for a note", openStorage(), openStorage()],
  ["full, but for the tab's own storage", openStorage(true), openStorage()],
  ["blocked, but for the tab's own storage", undefined, openStorage()],
])(
  "the same damage is told at the first start only: %s",
  async (_, saved, ofTheTab) => {
    give("localStorage", saved);
    give("sessionStorage", ofTheTab);
    for (let starts = 0; starts < 3; starts += 1) {
      const reportFirstFailureOf = createFirstReports();
      reportFirstFailureOf("readDismissedRadios")(new Error("Damaged"));
      reportFirstFailureOf("readSavedRows", { rows: "a" })(new Error("a"));
      reportFirstFailureOf("readSavedRows", { rows: "b" })(new Error("b"));
    }
    const { events } = await sentry.finish();
    expect(
      events.map(({ tags }) => [tags?.operation, tags?.rows ?? null])
    ).toEqual([
      ["readDismissedRadios", null],
      ["readSavedRows", "a"],
      ["readSavedRows", "b"],
    ]);
  }
);

test("many callers of one thing that doesn't load make one report, also with no storage", async () => {
  const reportFirstFailureOf = createFirstReports();
  for (let messages = 0; messages < 100; messages += 1) {
    reportFirstFailureOf("loadMidi")(new TypeError(`Failed ${messages}`));
  }
  const { events } = await sentry.finish();
  expect(events).toHaveLength(1);
});

test("what somebody asked for is told each time", async () => {
  reportFailureOf("removeFoundSong")(new Error("One"));
  reportFailureOf("removeFoundSong")(new RangeError("Two"));
  const { events } = await sentry.finish();
  expect(events).toHaveLength(2);
});
