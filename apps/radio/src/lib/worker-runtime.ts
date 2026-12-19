import { Session } from "@avoid.quest/sources";
import { Effect, Layer, ManagedRuntime } from "effect";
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
export function metadataSources(
  fetchImpl: Parameters<typeof createMetadataUpstreamFetch>[0]
): Layer.Layer<Session.Session> {
  const upstream = Object.assign(createMetadataUpstreamFetch(fetchImpl), {
    preconnect: () => undefined,
  });
  return Layer.mergeAll(
    Layer.succeed(FetchHttpClient.Fetch, upstream),
    Layer.succeed(Session.Session, Effect.runSync(Session.make))
  );
}

/** One per isolate, so the metadata API and the guide share cached responses. */
export const metadataLayer = metadataSources(fetch);
