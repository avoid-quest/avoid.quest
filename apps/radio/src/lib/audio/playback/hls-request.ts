import { PublicDns, SourceRequestConfig } from "@avoid.quest/sources";
import { Effect } from "effect";

import { runtime } from "@/lib/runtime";

type HlsLoaderContext = { url: string };

/** Each HLS request goes only to a host Kit's `PublicDns` finds public. */
export function createValidatedHlsFetchSetup({
  credentials = "omit",
}: { credentials?: RequestCredentials } = {}) {
  return async (
    context: HlsLoaderContext,
    init: RequestInit
  ): Promise<Request> => {
    const validation = await runtime
      .runPromise(
        Effect.flatMap(Effect.service(PublicDns), (dns) =>
          dns.validate(context.url)
        ).pipe(
          // hls.js's signal is its only deadline, not the runtime's five seconds.
          Effect.updateService(SourceRequestConfig, (config) => ({
            ...config,
            timeoutMs: Number.POSITIVE_INFINITY,
          }))
        ),
        {
          signal: init.signal ?? undefined,
        }
      )
      .catch(() => ({ ok: false }) as const);
    if (!validation.ok) {
      throw new Error("HLS contains an unsafe HLS resource URL");
    }

    return new Request(validation.url, {
      ...init,
      credentials,
      redirect: "error",
      referrerPolicy: "no-referrer",
    });
  };
}
