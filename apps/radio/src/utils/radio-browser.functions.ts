import { createServerFn } from "@tanstack/react-start";
import { Effect } from "effect";
import { z } from "zod";

import { workerMetadataCache } from "@/lib/metadata/edge-cache";
import { searchCachedRadioBrowser } from "@/lib/stations/directory-cache";
import { runtime } from "@/lib/worker-runtime";

import { rateLimitMiddleware } from "./middleware";
import { failAs, SEARCH_FAILED, validateServerInput } from "./server-input";

export const radioBrowserSearch = createServerFn({ method: "POST" })
  .middleware([rateLimitMiddleware("radio-browser-search")])
  .validator(
    validateServerInput(
      z.object({
        limit: z.number().int().min(1).max(100),
        query: z.string().trim().min(1).max(200),
      })
    )
  )
  .handler(({ data }) =>
    runtime.runPromise(
      searchCachedRadioBrowser(
        workerMetadataCache,
        data.query,
        data.limit
      ).pipe(
        Effect.map((results) => ({ results })),
        failAs({
          ...SEARCH_FAILED,
          code: "RADIO_BROWSER_SEARCH_FAILED",
        })
      )
    )
  );
