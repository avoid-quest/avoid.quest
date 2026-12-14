import { PublicDns, SourceRequestConfig } from "@avoid.quest/sources";
import { YouTube } from "@avoid.quest/sources/youtube";
import { Layer, ManagedRuntime } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";

/**
 * The browser's sources. Requests send no credentials, referrer or trace
 * headers and follow no redirect (a YouTube stream probe may, to its
 * instance's proxy hosts); each has five seconds, and nothing is cached.
 */
export const layer = Layer.mergeAll(YouTube.layer, PublicDns.layer).pipe(
  Layer.provide(FetchHttpClient.layer),
  Layer.merge(
    Layer.succeed(FetchHttpClient.RequestInit, {
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
    })
  ),
  Layer.merge(
    Layer.succeed(SourceRequestConfig, { cacheTtlMs: 0, timeoutMs: 5000 })
  ),
  Layer.merge(Layer.succeed(HttpClient.TracerPropagationEnabled, false))
);

export const runtime = ManagedRuntime.make(layer);
