import { ManagedRuntime } from "effect";
import { vi } from "vitest";

import { metadataLayer } from "@/lib/worker-runtime";

import type { MetadataCache } from "./cache";
import { createMetadataUpstreamFetch } from "./upstream-fetch";

/** A Radio runtime of its own, so a test's responses are never cached for another. */
export function createMetadataRuntime(
  fetchImpl: Parameters<typeof createMetadataUpstreamFetch>[0]
) {
  return ManagedRuntime.make(
    metadataLayer(createMetadataUpstreamFetch(fetchImpl))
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
