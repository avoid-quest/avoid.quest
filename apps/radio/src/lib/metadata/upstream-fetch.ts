import { validateResolvedPublicStreamUrl } from "@/lib/proxy/url-policy";
import type {
  StreamHostnameResolver,
  StreamUrlValidationFailure,
} from "@/lib/proxy/url-policy";

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

// @effect-diagnostics-next-line extendsNativeError:off -- plain async fetch policy error outside Effect
export class RadioMetadataValidationError extends Error {
  readonly reason: StreamUrlValidationFailure;

  constructor(reason: StreamUrlValidationFailure) {
    super(`Radio metadata URL validation failed: ${reason}`);
    this.reason = reason;
  }
}

export async function cancelResponseBody(response: Response): Promise<void> {
  if (!response.body) {
    return;
  }
  try {
    await response.body.cancel();
  } catch {
    // Some runtimes lock the stream once read/cancel has already happened.
  }
}

export function createMetadataUpstreamFetch(
  fetchImpl: FetchLike,
  resolveHostname: StreamHostnameResolver | false | undefined = fetchImpl ===
  globalThis.fetch
    ? undefined
    : false
) {
  // Effect's HTTP client passes a URL and `init`; a Request's own fields aren't read.
  return async function fetchFollowingPublicRedirects(
    input: string | URL | Request,
    init: RequestInit = {}
  ): Promise<Response> {
    const signal = init.signal ?? undefined;
    const fetchRedirect = async (
      currentUrl: string,
      redirects: number
    ): Promise<Response> => {
      const currentValidation = await validateResolvedPublicStreamUrl(
        currentUrl,
        {
          resolveHostname,
          signal,
        }
      );
      if (!currentValidation.ok) {
        throw new RadioMetadataValidationError(currentValidation.reason);
      }
      const validatedUrl = currentValidation.url;

      const response = await fetchImpl(validatedUrl, {
        ...init,
        redirect: "manual",
      });

      if (!REDIRECT_STATUSES.has(response.status)) {
        return response;
      }

      const location = response.headers.get("location");
      if (!location) {
        return response;
      }

      await cancelResponseBody(response);
      const nextUrl = new URL(location, validatedUrl).toString();
      const validation = await validateResolvedPublicStreamUrl(nextUrl, {
        resolveHostname,
        signal,
      });
      if (!validation.ok) {
        throw new RadioMetadataValidationError(validation.reason);
      }
      if (redirects >= MAX_REDIRECTS) {
        throw new Error("Radio metadata upstream exceeded redirect limit");
      }
      return await fetchRedirect(validation.url, redirects + 1);
    };

    return await fetchRedirect(
      input instanceof Request ? input.url : String(input),
      0
    );
  };
}

/** One per isolate: kit calls share cached responses only through one fetch. */
export const metadataUpstreamFetch = createMetadataUpstreamFetch(fetch);

export type MetadataUpstreamFetch = ReturnType<
  typeof createMetadataUpstreamFetch
>;
