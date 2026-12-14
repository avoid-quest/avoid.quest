import { Layer, ManagedRuntime } from "effect";
import { FetchHttpClient } from "effect/http";
import { TestClock } from "effect/testing";
import { vi } from "vitest";

import { answerDns } from "@/lib/public-dns-fixture";
import { metadataLayer } from "@/lib/worker-runtime";

import type { MetadataCache } from "./cache";

/**
 * A Radio runtime of its own, so a test's responses are never cached for
 * another; at `time`, on a `TestClock` stopped there, when one is given.
 */
export function createMetadataRuntime(
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response>,
  time?: number
) {
  const fetch = (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    // Every made-up host resolves to a public address.
    return answerDns(url, init) ?? fetchImpl(url, init);
  };
  const layer = metadataLayer.pipe(
    Layer.provide(
      Layer.succeed(
        FetchHttpClient.Fetch,
        Object.assign(fetch, { preconnect: () => undefined })
      )
    )
  );
  return ManagedRuntime.make(
    time === undefined
      ? layer
      : Layer.merge(
          layer,
          Layer.effectDiscard(TestClock.setTime(time)).pipe(
            Layer.provideMerge(TestClock.layer())
          )
        )
  );
}

export function createMetadataCacheFixture() {
  const entries = new Map<string, string>();
  const get = vi.fn((key: string) =>
    Promise.resolve(JSON.parse(entries.get(key) ?? "null"))
  );
  const put = vi.fn(
    (key: string, value: string, _options: { expirationTtl: number }) => {
      entries.set(key, value);
      return Promise.resolve();
    }
  );
  return { cache: { get, put } as unknown as MetadataCache, entries, get, put };
}
