import { afterEach, expect, mock, test } from "bun:test";

import { Effect } from "effect";

const waiting: Promise<unknown>[] = [];
// oxlint-disable-next-line avoid/no-mock-soup-in-tests -- Only a Worker has this module, so here there is no real one.
void mock.module("cloudflare:workers", () => ({
  env: {},
  waitUntil: (promise: Promise<unknown>) => {
    waiting.push(promise);
  },
}));

const originalCaches = globalThis.caches;
afterEach(() => {
  globalThis.caches = originalCaches;
});

test("keeps an entry in the edge cache under a short address, for a minute at least", async () => {
  const { edgeStore } = await import("./edge-store");
  const kept = new Map<string, Response>();
  Reflect.set(globalThis, "caches", {
    default: {
      match: (url: string) => Promise.resolve(kept.get(url)?.clone()),
      put: (url: string, response: Response) => {
        kept.set(url, response);
        return Promise.resolve();
      },
    },
  });
  const key = `radio/live-status ${"https://radio.example/".repeat(200)}`;

  expect(await Effect.runPromise(edgeStore.get(key))).toBeUndefined();
  await Effect.runPromise(edgeStore.set(key, "{}", 90_500));
  await Effect.runPromise(edgeStore.set("other", "[]", 1000));
  expect(await Effect.runPromise(edgeStore.get(key))).toBe("{}");
  expect(await Effect.runPromise(edgeStore.get("other"))).toBe("[]");

  expect(
    [...kept].map(([url, response]) => [
      new URL(url).pathname.length,
      response.headers.get("cache-control"),
    ])
  ).toEqual([
    ["/__sources/".length + 64, "public, max-age=91"],
    ["/__sources/".length + 64, "public, max-age=60"],
  ]);
  expect(waiting).toHaveLength(2);
});
