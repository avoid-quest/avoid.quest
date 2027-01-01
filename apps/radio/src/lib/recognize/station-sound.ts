import { AppError, problemResponse } from "@avoid.quest/error";
import { openSound } from "@avoid.quest/sources";
import { Exit } from "effect";

import { createProxyRequestPolicy } from "@/lib/proxy/request-policy";
import type { RateLimitEnv } from "@/lib/rate-limit";
import { metadataRuntime } from "@/lib/worker-runtime";

const refuse = (requestId: string, status: number, code: string) =>
  problemResponse(
    new AppError({
      category: status === 502 ? "dependency" : "validation",
      code: `STATION_SOUND_${code}`,
      expected: true,
      safeMessage: "Couldn't listen to this address",
      status,
    }),
    { requestId }
  );

export type StationSoundEnv = {
  readonly "station-sound-rate-limit"?: RateLimitEnv["proxy-rate-limit"];
};

export function handleStationSoundRequest(
  request: Request,
  env: StationSoundEnv,
  runtime: typeof metadataRuntime = metadataRuntime
): Promise<Response> {
  return createProxyRequestPolicy().run({
    env: { "proxy-rate-limit": env["station-sound-rate-limit"] },
    fallback: {
      category: "infrastructure",
      code: "STATION_SOUND_INTERNAL_ERROR",
      expected: false,
      safeMessage: "Internal server error",
      status: 500,
    },
    identifier: "station-sound",
    operation: "station-sound.GET",
    request,
    run: async ({ requestId }) => {
      if (request.headers.get("sec-fetch-site") !== "same-origin") {
        return refuse(requestId, 403, "CROSS_ORIGIN");
      }
      const url = new URL(request.url).searchParams.get("url");
      if (!url) {
        return refuse(requestId, 400, "URL_REQUIRED");
      }
      const opened = await runtime.runPromiseExit(
        openSound(url, { range: request.headers.get("range") }),
        { signal: request.signal }
      );
      if (Exit.isFailure(opened)) {
        return refuse(requestId, 502, "UNREACHABLE");
      }
      const { body, headers, status } = opened.value;
      const range = headers.get("content-range");
      const isPlaylist = headers.get("content-type")?.includes("mpegurl");
      return new Response(body, {
        headers: {
          "Cache-Control": "no-store",
          "Content-Disposition": "attachment",
          "Content-Type": isPlaylist
            ? "application/vnd.apple.mpegurl"
            : "application/octet-stream",
          "Cross-Origin-Resource-Policy": "same-origin",
          "X-Content-Type-Options": "nosniff",
          "x-request-id": requestId,
          ...(range ? { "Content-Range": range } : {}),
        },
        status,
      });
    },
  });
}
