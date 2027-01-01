import { ManagedRuntime } from "effect";
import { FetchHttpClient } from "effect/http";

export const runtime = ManagedRuntime.make(FetchHttpClient.layer);
