import { PublicHttpLayer, Session } from "@avoid.quest/sources";
import { Layer, ManagedRuntime } from "effect";
import { FetchHttpClient } from "effect/http";

import { ServerLoggerLayer } from "@/lib/logger";

export const runtime = ManagedRuntime.make(
  Layer.mergeAll(Session.layer, FetchHttpClient.layer, ServerLoggerLayer)
);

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

export const metadataRuntime = makeMetadataRuntime();
