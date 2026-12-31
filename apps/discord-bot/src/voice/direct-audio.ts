import type { LookupAddress, LookupOptions } from "node:dns";
import { request as requestHttp } from "node:http";
import type { IncomingMessage } from "node:http";
import { request as requestHttps } from "node:https";
import type { LookupFunction } from "node:net";
import { Readable } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";

import {
  fetchPublicHttpUrlWithValidatedRedirects,
  resolvePublicHostnameWithDoh,
} from "@avoid.quest/sources";
import type {
  FetchLike,
  PublicHostnameResolver,
  ResolvedPublicHttpUrlFailure,
  ValidatedRedirectFailure,
} from "@avoid.quest/sources";
import { isPublicHost, publicSocketLookup } from "@avoid.quest/sources/node";

type PublicHttpRedirectFailure =
  ValidatedRedirectFailure<ResolvedPublicHttpUrlFailure>;
type SocketAddressResolver = (
  hostname: string,
  options: LookupOptions
) => Promise<readonly LookupAddress[]>;

type FetchDirectAudioStreamOptions = {
  fetchImpl?: FetchLike;
  headerFetchTimeoutMs?: number;
  resolveHostname?: PublicHostnameResolver | false;
  resolveSocketAddresses?: SocketAddressResolver;
  signal?: AbortSignal;
};

export type DirectAudioStream = {
  resolvedUrl: string;
  stream: Readable;
};

const DIRECT_AUDIO_MAX_REDIRECTS = 5;
const DIRECT_AUDIO_HEADER_FETCH_TIMEOUT_MS = 10_000;
const DIRECT_AUDIO_USER_AGENT = "avoid.quest-discord-bot/1.0";

const DIRECT_AUDIO_ERROR_MESSAGES = {
  "cross-origin": "Direct audio redirect changed origin.",
  "hostname-resolution-failed": "Failed to resolve direct audio host.",
  "insecure-protocol": "Direct audio URLs must use HTTPS.",
  "internal-address": "Direct audio URLs cannot point to internal addresses.",
  "invalid-protocol": "Direct audio URLs must use HTTP or HTTPS.",
  "invalid-url": "Invalid direct audio URL.",
  "missing-location": "Direct audio redirect missing Location header.",
  "opaque-redirect": "Direct audio redirect hides its destination.",
  "streaming-body-redirect":
    "Direct audio redirect cannot resend a streamed body.",
  "too-many-redirects": "Too many direct audio redirects.",
} as const satisfies Record<PublicHttpRedirectFailure, string>;

// @effect-diagnostics-next-line extendsNativeError:off -- thrown across plain async fetch/redirect boundary outside Effect
export class DirectAudioFetchError extends Error {
  readonly reason: PublicHttpRedirectFailure;
  readonly url: string;

  constructor(reason: PublicHttpRedirectFailure, url: string) {
    super(DIRECT_AUDIO_ERROR_MESSAGES[reason]);
    this.name = "DirectAudioFetchError";
    this.reason = reason;
    this.url = url;
  }
}

// @effect-diagnostics-next-line extendsNativeError:off -- passed as AbortController reason outside Effect
export class DirectAudioHeaderTimeoutError extends Error {
  constructor() {
    super("Direct audio header fetch timed out.");
    this.name = "DirectAudioHeaderTimeoutError";
  }
}

async function cancelBody(response: Response): Promise<void> {
  if (!response.body) {
    return;
  }

  try {
    await response.body.cancel();
  } catch {
    // Some runtimes lock the body once the stream has been handed off.
  }
}

function createHeaderFetchSignal(
  signal: AbortSignal | undefined,
  timeoutMs: number
): { cleanup: () => void; signal: AbortSignal } {
  const controller = new AbortController();
  const timeout = setTimeout(() => {
    controller.abort(new DirectAudioHeaderTimeoutError());
  }, timeoutMs);

  const abortFromCaller = () => {
    controller.abort(signal?.reason);
  };

  if (signal?.aborted) {
    abortFromCaller();
  } else {
    signal?.addEventListener("abort", abortFromCaller, { once: true });
  }

  return {
    cleanup: () => {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abortFromCaller);
    },
    signal: controller.signal,
  };
}

function isNonPublicSocketError(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    error.code === "ERR_NON_PUBLIC_ADDRESS"
  );
}

function createPublicSocketLookup(
  url: string,
  resolveSocketAddresses?: SocketAddressResolver
): LookupFunction {
  if (!resolveSocketAddresses) {
    return (hostname, options, answer) => {
      publicSocketLookup(hostname, options, (failure, address, family) => {
        if (failure) {
          answer(
            new DirectAudioFetchError(
              isNonPublicSocketError(failure)
                ? "internal-address"
                : "hostname-resolution-failed",
              url
            ),
            "",
            0
          );
          return;
        }
        if (Array.isArray(address)) {
          answer(null, address);
          return;
        }
        answer(null, address, family ?? 4);
      });
    };
  }

  return (hostname, options, answer) => {
    const lookUp = async () => {
      let publicAddresses: LookupAddress[];
      try {
        const addresses = await resolveSocketAddresses(hostname, options);
        publicAddresses = addresses.filter(({ address }) =>
          isPublicHost(address)
        );
      } catch {
        answer(
          new DirectAudioFetchError("hostname-resolution-failed", url),
          "",
          0
        );
        return;
      }

      const [first] = publicAddresses;
      if (!first) {
        answer(new DirectAudioFetchError("internal-address", url), "", 0);
        return;
      }
      if (options.all) {
        answer(null, publicAddresses);
        return;
      }
      answer(null, first.address, first.family);
    };
    void lookUp();
  };
}

function headersToObject(
  headers: HeadersInit | undefined
): Record<string, string> {
  const normalized = new Headers(headers);
  return Object.fromEntries(normalized.entries());
}

function incomingHeadersToHeaders(
  headers: NodeJS.Dict<string | string[]>
): Headers {
  const responseHeaders = new Headers();
  for (const [name, value] of Object.entries(headers)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        responseHeaders.append(name, item);
      }
      continue;
    }

    if (value !== undefined) {
      responseHeaders.set(name, value);
    }
  }
  return responseHeaders;
}

function incomingMessageToWebStream(
  res: IncomingMessage
): ReadableStream<Uint8Array> {
  const iterator: AsyncIterator<unknown, unknown> = res[Symbol.asyncIterator]();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await iterator.next();
      if (done) {
        controller.close();
        return;
      }
      if (typeof value === "string") {
        controller.enqueue(new TextEncoder().encode(value));
      } else if (value instanceof Uint8Array) {
        controller.enqueue(value);
      }
    },
    async cancel() {
      res.destroy();
      await iterator.return?.();
    },
  });
}

function createDirectAudioNodeFetch(
  resolveSocketAddresses?: SocketAddressResolver
): FetchLike {
  return (input, init = {}) =>
    // oxlint-disable-next-line promise/avoid-new -- Node's http tells by calls and events
    new Promise<Response>((resolve, reject) => {
      const url = new URL(input);
      const request = url.protocol === "https:" ? requestHttps : requestHttp;
      const req = request(
        url,
        {
          headers: headersToObject(init.headers),
          lookup: createPublicSocketLookup(input, resolveSocketAddresses),
          method: init.method ?? "GET",
          signal: init.signal ?? undefined,
        },
        (res) => {
          resolve(
            new Response(incomingMessageToWebStream(res), {
              headers: incomingHeadersToHeaders(res.headers),
              status: res.statusCode ?? 500,
              statusText: res.statusMessage,
            })
          );
        }
      );

      req.on("error", reject);
      req.end();
    });
}

export async function fetchDirectAudioStream(
  url: string,
  {
    fetchImpl,
    headerFetchTimeoutMs = DIRECT_AUDIO_HEADER_FETCH_TIMEOUT_MS,
    resolveHostname,
    resolveSocketAddresses,
    signal,
  }: FetchDirectAudioStreamOptions = {}
): Promise<DirectAudioStream> {
  const audioFetchImpl =
    fetchImpl ?? createDirectAudioNodeFetch(resolveSocketAddresses);
  const headerFetch = createHeaderFetchSignal(signal, headerFetchTimeoutMs);
  let redirectResult: Awaited<
    ReturnType<typeof fetchPublicHttpUrlWithValidatedRedirects>
  >;

  try {
    redirectResult = await fetchPublicHttpUrlWithValidatedRedirects({
      fetchImpl: audioFetchImpl,
      init: {
        headers: {
          "User-Agent": DIRECT_AUDIO_USER_AGENT,
        },
        signal: headerFetch.signal,
      },
      maxRedirects: DIRECT_AUDIO_MAX_REDIRECTS,
      resolveHostname: resolveHostname ?? resolvePublicHostnameWithDoh,
      url,
    });
  } catch (error) {
    if (headerFetch.signal.reason instanceof DirectAudioHeaderTimeoutError) {
      throw headerFetch.signal.reason;
    }
    throw error;
  } finally {
    headerFetch.cleanup();
  }

  if (!redirectResult.ok) {
    if (headerFetch.signal.reason instanceof DirectAudioHeaderTimeoutError) {
      throw headerFetch.signal.reason;
    }

    throw new DirectAudioFetchError(
      redirectResult.failure.reason,
      redirectResult.failure.url
    );
  }

  if (!redirectResult.response.ok) {
    await cancelBody(redirectResult.response);
    throw new Error(
      `Direct audio fetch failed: ${redirectResult.response.status} ${redirectResult.response.statusText}`
    );
  }

  if (!redirectResult.response.body) {
    throw new Error("Direct audio response did not include a body.");
  }

  return {
    resolvedUrl: redirectResult.resolvedUrl,
    stream: Readable.fromWeb(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- the same stream: `fetch` has the browser's type for it, and Node its own
      redirectResult.response.body as unknown as NodeReadableStream<Uint8Array>
    ),
  };
}
