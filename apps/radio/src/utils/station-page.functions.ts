import { runServerFn } from "@avoid.quest/error";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { readStationPage } from "@/lib/stations/station-page";
import { metadataRuntime } from "@/lib/worker-runtime";

import { rateLimitMiddleware } from "./middleware";
import { validateServerInput } from "./server-input";

export const stationPage = createServerFn({ method: "POST" })
  .middleware([rateLimitMiddleware("station-page")])
  .validator(
    validateServerInput(
      z.object({ url: z.url({ protocol: /^https?$/u }).max(2048) })
    )
  )
  .handler(({ data }) =>
    runServerFn({
      fallback: {
        category: "dependency",
        code: "STATION_PAGE_FAILED",
        expected: true,
        safeMessage: "Couldn't reach that site",
        status: 502,
      },
      operation: "stationPage",
      run: () => metadataRuntime.runPromise(readStationPage(data.url)),
    })
  );
