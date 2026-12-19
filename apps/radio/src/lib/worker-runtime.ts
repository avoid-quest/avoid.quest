import { Session } from "@avoid.quest/sources";
import { Layer, ManagedRuntime } from "effect";
import { FetchHttpClient } from "effect/http";

import { createMetadataUpstreamFetch } from "@/lib/metadata/upstream-fetch";

/** The Worker's kit sources: the platform `fetch` and one Session per isolate. */
export const runtime = ManagedRuntime.make(
  Layer.mergeAll(Session.layer, FetchHttpClient.layer)
);

/**
 * Now-playing and guide lookups: `fetch` checks every upstream hop against the
 * public-URL policy, and the lookups keep their own Session.
 */
export function makeMetadataRuntime(
  fetchImpl: Parameters<typeof createMetadataUpstreamFetch>[0]
) {
  const upstream = Object.assign(createMetadataUpstreamFetch(fetchImpl), {
    preconnect: () => undefined,
  });
  return ManagedRuntime.make(
    Layer.mergeAll(
      Session.layer,
      FetchHttpClient.layer,
      Layer.succeed(FetchHttpClient.Fetch, upstream)
    )
  );
}

export type MetadataRuntime = ReturnType<typeof makeMetadataRuntime>;

/** One per isolate, so the metadata API and the guide share cached responses. */
export const metadataRuntime = makeMetadataRuntime(fetch);
