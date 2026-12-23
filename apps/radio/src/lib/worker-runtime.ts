import { resolvePublicHostnameWithDoh, Session } from "@avoid.quest/sources";
import { Layer, ManagedRuntime } from "effect";
import { FetchHttpClient } from "effect/http";

import { ServerLoggerLayer } from "@/lib/logger";
import { createMetadataUpstreamFetch } from "@/lib/metadata/upstream-fetch";

/**
 * The Worker's kit sources: the platform `fetch` and one Session per isolate.
 * Effects run here log one JSON line per event (see `@/lib/logger`).
 */
export const runtime = ManagedRuntime.make(
  Layer.mergeAll(Session.layer, FetchHttpClient.layer, ServerLoggerLayer)
);

/**
 * Now-playing and guide lookups: `fetch` checks every upstream hop against the
 * public-URL policy, and the lookups keep their own Session.
 */
export function makeMetadataRuntime(
  ...args: Parameters<typeof createMetadataUpstreamFetch>
) {
  const upstream = Object.assign(createMetadataUpstreamFetch(...args), {
    preconnect: () => undefined,
  });
  return ManagedRuntime.make(
    Layer.mergeAll(
      Session.layer,
      FetchHttpClient.layer,
      ServerLoggerLayer,
      Layer.succeed(FetchHttpClient.Fetch, upstream)
    )
  );
}

export type MetadataRuntime = ReturnType<typeof makeMetadataRuntime>;

/**
 * One per isolate, so the metadata API and the guide share cached responses.
 * Pass `resolvePublicHostnameWithDoh` explicitly so instrumentation wrapping
 * `globalThis.fetch` after module load (e.g. Sentry) cannot switch DNS checks off.
 */
export const metadataRuntime = makeMetadataRuntime(
  (input, init) => globalThis.fetch(input, init),
  resolvePublicHostnameWithDoh
);
