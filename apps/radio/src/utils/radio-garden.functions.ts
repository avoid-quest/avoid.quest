import { createServerFn } from "@tanstack/react-start";
import { Effect } from "effect";
import { z } from "zod";

import { workerMetadataCache } from "@/lib/metadata/edge-cache";
import type { RadioGardenSearchCandidate } from "@/lib/platform-client";
import {
  resolveRadioGardenStreamUrl,
  searchCachedRadioGarden,
} from "@/lib/stations/directory-cache";
import { runtime } from "@/lib/worker-runtime";

import { rateLimitMiddleware } from "./middleware";
import { failAs, SEARCH_FAILED, validateServerInput } from "./server-input";

const RadioGardenSearchSchema = z.object({
  query: z.string().min(1, "Search query is required").max(200),
});

const RADIO_GARDEN_SEARCH_LIMIT = 10;

const RadioGardenStreamSchema = z.object({
  channelId: z
    .string()
    .min(1, "Channel ID is required")
    .max(100)
    .regex(/^[\w-]+$/, "Invalid Radio Garden channel ID"),
});

export const radioGardenSearch = createServerFn({ method: "POST" })
  .middleware([rateLimitMiddleware("radio-garden-search")])
  .validator(validateServerInput(RadioGardenSearchSchema))
  .handler(({ data }) =>
    runtime.runPromise(
      searchCachedRadioGarden(workerMetadataCache, data.query).pipe(
        Effect.flatMap((results) =>
          Effect.forEach(
            results.slice(0, RADIO_GARDEN_SEARCH_LIMIT),
            (result) =>
              resolveRadioGardenStreamUrl(result.channelId).pipe(
                Effect.map((streamUrl) => ({ ...result, streamUrl })),
                Effect.catchCause(() => Effect.succeed(null))
              ),
            { concurrency: "unbounded" }
          )
        ),
        Effect.map((candidates) => ({
          results: candidates.filter(
            (candidate): candidate is RadioGardenSearchCandidate =>
              candidate !== null
          ),
        })),
        failAs({
          ...SEARCH_FAILED,
          code: "RADIO_GARDEN_SEARCH_FAILED",
        })
      )
    )
  );

export const radioGardenStream = createServerFn({ method: "POST" })
  .middleware([rateLimitMiddleware("radio-garden-stream")])
  .validator(validateServerInput(RadioGardenStreamSchema))
  .handler(({ data }) =>
    runtime.runPromise(
      resolveRadioGardenStreamUrl(data.channelId).pipe(
        Effect.map((streamUrl) => ({ streamUrl })),
        failAs({
          category: "dependency",
          code: "RADIO_GARDEN_STREAM_FAILED",
          expected: false,
          safeMessage: "Failed to resolve station stream",
          status: 500,
        })
      )
    )
  );
