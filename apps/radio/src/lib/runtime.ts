import { ManagedRuntime } from "effect";
import { FetchHttpClient } from "effect/http";

/** The browser's kit sources (YouTube); each call brings its own Session. */
export const runtime = ManagedRuntime.make(FetchHttpClient.layer);
