import { runServerFn } from "@avoid.quest/error";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { edgeStore } from "@/lib/metadata/edge-store";
import { searchCachedRadioBrowser } from "@/lib/stations/directory-cache";

import { rateLimitMiddleware } from "./middleware";
import { validateServerInput } from "./server-input";

export const radioBrowserSearch = createServerFn({ method: "POST" })
  .middleware([rateLimitMiddleware("radio-browser-search")])
  .validator(
    validateServerInput(
      z.object({
        // Each asks DNS two questions, and one request here has 50 of its own.
        limit: z.number().int().min(1).max(15),
        query: z.string().trim().min(1).max(200),
      })
    )
  )
  .handler(({ data }) =>
    runServerFn({
      fallback: {
        category: "dependency",
        code: "RADIO_BROWSER_SEARCH_FAILED",
        expected: false,
        safeMessage: "Search failed",
        status: 500,
      },
      operation: "radioBrowserSearch",
      run: async () => ({
        results: await searchCachedRadioBrowser(
          edgeStore,
          data.query,
          data.limit
        ),
      }),
    })
  );
