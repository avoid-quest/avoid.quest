import { fetchPublicHttpUrlWithValidatedRedirects } from "@avoid.quest/sources";
import type { FetchLike } from "@avoid.quest/sources";

import type {
  StreamHostnameResolver,
  StreamUrlValidationFailure,
} from "@/lib/proxy/url-policy";

// @effect-diagnostics-next-line extendsNativeError:off -- plain async fetch policy error outside Effect
export class RadioMetadataValidationError extends Error {
  readonly reason: StreamUrlValidationFailure;

  constructor(reason: StreamUrlValidationFailure) {
    super(`Radio metadata URL validation failed: ${reason}`);
    this.reason = reason;
  }
}

export function createMetadataUpstreamFetch(
  fetchImpl: FetchLike,
  resolveHostname?: StreamHostnameResolver | false
) {
  // Effect's HTTP client passes a URL and `init`; a Request's own fields aren't read.
  return async function fetchFollowingPublicRedirects(
    input: string | URL | Request,
    init: RequestInit = {}
  ): Promise<Response> {
    // Kit validates the first URL and each redirect target once before it is sent.
    const result = await fetchPublicHttpUrlWithValidatedRedirects({
      fetchImpl,
      init,
      resolveHostname,
      url: input instanceof Request ? input.url : String(input),
    });
    if (result.ok) {
      return result.response;
    }
    const { reason } = result.failure;
    switch (reason) {
      case "hostname-resolution-failed":
      case "internal-address":
      case "invalid-protocol":
      case "invalid-url": {
        throw new RadioMetadataValidationError(reason);
      }
      default: {
        throw new Error(`Radio metadata upstream redirect rejected: ${reason}`);
      }
    }
  };
}

export type MetadataUpstreamFetch = ReturnType<
  typeof createMetadataUpstreamFetch
>;
