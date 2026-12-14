import { Layer, ManagedRuntime } from "effect";
import { TestClock } from "effect/testing";
import { vi } from "vitest";

import { metadataLayer } from "@/lib/worker-runtime";

import type { MetadataCache } from "./cache";
import { createMetadataUpstreamFetch } from "./upstream-fetch";

/**
 * A Radio runtime of its own, so a test's responses are never cached for
 * another; at `time`, on a `TestClock` stopped there, when one is given.
 */
export function createMetadataRuntime(
  fetchImpl: Parameters<typeof createMetadataUpstreamFetch>[0],
  time?: number
) {
  const layer = metadataLayer(createMetadataUpstreamFetch(fetchImpl));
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
