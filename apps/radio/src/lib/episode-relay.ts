import { httpStatus, isSourceError, openLink } from "@avoid.quest/sources";
import { Radio } from "@avoid.quest/sources/radio";
import { Effect } from "effect";

import { createProxyRequestPolicy } from "@/lib/proxy/request-policy";
import type { RateLimitEnv } from "@/lib/rate-limit";
import { runtime } from "@/lib/worker-runtime";

const SOUND = "audio/*, video/mp4, application/ogg, application/octet-stream";

export const relayEpisode = Effect.fn("radio.relayEpisode")(
  function* (page: string, range: string | null) {
    const { primary } = yield* Radio.getMedia(page);
    if (!primary) {
      return new Response("No recording", { status: 404 });
    }
    const answer = yield* openLink(primary.url, {
      accept: SOUND,
      hosts: [new URL(primary.url).hostname],
      ...(range === null ? {} : { headers: { range } }),
    });
    answer.headers.set("accept-ranges", "bytes");
    answer.headers.set("cache-control", "private, max-age=3600");
    return answer;
  },
  Effect.catch((failure) =>
    Effect.logWarning(failure).pipe(
      Effect.as(
        new Response("The station doesn't give it out right now", {
          headers: { "cache-control": "no-store" },
          status: isSourceError(failure) ? httpStatus(failure) : 502,
        })
      )
    )
  )
);

export function handleEpisodeRequest(
  request: Request,
  env: RateLimitEnv
): Promise<Response> {
  return createProxyRequestPolicy().run({
    env,
    fallback: {
      category: "infrastructure",
      code: "EPISODE_INTERNAL_ERROR",
      expected: false,
      safeMessage: "Internal server error",
      status: 500,
    },
    identifier: "episode",
    operation: "episode.GET",
    request,
    run: () => {
      if (request.headers.get("sec-fetch-site") === "cross-site") {
        return Promise.resolve(new Response("Only for Radio", { status: 403 }));
      }
      return runtime.runPromise(
        relayEpisode(
          new URL(request.url).searchParams.get("url") ?? "",
          request.headers.get("range")
        ),
        { signal: request.signal }
      );
    },
  });
}
