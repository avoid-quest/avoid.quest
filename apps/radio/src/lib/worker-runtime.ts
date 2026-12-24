import { PublicHttpLayer, Session } from "@avoid.quest/sources";
import { Layer, ManagedRuntime } from "effect";
import { FetchHttpClient } from "effect/http";

import { ServerLoggerLayer } from "@/lib/logger";

/**
 * The Worker's kit sources: the platform `fetch` and one Session per isolate.
 * Effects run here log one JSON line per event (see `@/lib/logger`).
 */
export const runtime = ManagedRuntime.make(
  Layer.mergeAll(Session.layer, FetchHttpClient.layer, ServerLoggerLayer)
);

/**
 * For addresses that listeners give: now-playing sources, the guide and
 * stations' web pages. Every hop has to lead to a public address, and these
 * reads keep their own Session.
 */
export function makeMetadataRuntime(fetchImpl?: typeof fetch) {
  return ManagedRuntime.make(
    Layer.mergeAll(
      Session.layer,
      PublicHttpLayer.pipe(Layer.provide(FetchHttpClient.layer)),
      ServerLoggerLayer,
      fetchImpl ? Layer.succeed(FetchHttpClient.Fetch, fetchImpl) : Layer.empty
    )
  );
}

/** One per isolate, so the metadata API and the guide share what they read. */
export const metadataRuntime = makeMetadataRuntime();
