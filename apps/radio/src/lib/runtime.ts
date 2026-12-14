import { YouTube } from "@avoid.quest/sources/youtube";
import { Layer, ManagedRuntime } from "effect";
import { FetchHttpClient } from "effect/http";

export const runtime = ManagedRuntime.make(
  YouTube.layer.pipe(Layer.provide(FetchHttpClient.layer))
);
