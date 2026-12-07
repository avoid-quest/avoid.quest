import type { LookupAddress, LookupOptions } from "node:dns";
import { type IncomingMessage, request as requestHttp } from "node:http";
import { request as requestHttps } from "node:https";
import type { LookupFunction } from "node:net";
import { Readable } from "node:stream";
import { isPublicHost, publicSocketLookup } from "@avoid.quest/sources/node";
import {
  fetchPublicHttpUrlWithValidatedRedirects,
  type PublicHostnameResolver,
  type PublicHttpRedirectFailure,
  resolvePublicHostnameWithDoh,
} from "@avoid.quest/url-policy";

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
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
  "hostname-resolution-failed": "Failed to resolve direct audio host.",
  "internal-address": "Direct audio URLs cannot point to internal addresses.",
  "invalid-protocol": "Direct audio URLs must use HTTP or HTTPS.",
  "invalid-url": "Invalid direct audio URL.",
  "missing-location": "Direct audio redirect missing Location header.",
  "too-many-redirects": "Too many direct audio redirects.",
} as const satisfies Record<PublicHttpRedirectFailure, string>;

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
    return (hostname, options, callback) => {
      publicSocketLookup(hostname, options, (error, address, family) => {
        if (error) {
          callback(
            new DirectAudioFetchError(
              isNonPublicSocketError(error)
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
          callback(null, address);
          return;
        }
        callback(null, address, family ?? 4);
      });
    };
  }

  return (hostname, options, callback) => {
    resolveSocketAddresses(hostname, options)
      .then((addresses) => {
        const publicAddresses = addresses.filter(
          ({ address: candidateAddress }) => isPublicHost(candidateAddress)
        );

        if (publicAddresses.length === 0) {
          callback(new DirectAudioFetchError("internal-address", url), "", 0);
          return;
        }

        if (options.all) {
          callback(null, [...publicAddresses]);
          return;
        }

        const [address] = publicAddresses;
        if (!address) {
          callback(
            new DirectAudioFetchError("hostname-resolution-failed", url),
            "",
            0
          );
          return;
        }

        callback(null, address.address, address.family);
      })
      .catch(() => {
        callback(
          new DirectAudioFetchError("hostname-resolution-failed", url),
          "",
          0
        );
      });
  };
}

function headersToObject(
  headers: HeadersInit | undefined
): Record<string, string> {
  const normalized = new Headers(headers);
  const output: Record<string, string> = {};
  normalized.forEach((value, key) => {
    output[key] = value;
  });
  return output;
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
  const iterator = res[Symbol.asyncIterator]();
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

async function* iterateWebStream(
  stream: ReadableStream<Uint8Array>
): AsyncGenerator<Uint8Array> {
  const reader = stream.getReader();
  let completed = false;
  try {
    while (!completed) {
      // biome-ignore lint/performance/noAwaitInLoops: stream chunks must be yielded sequentially in order
      const { done, value } = await reader.read();
      if (done) {
        completed = true;
        return;
      }
      yield value;
    }
  } finally {
    if (!completed) {
      await reader.cancel().catch(() => undefined);
    }
    reader.releaseLock();
  }
}

function createDirectAudioNodeFetch(
  resolveSocketAddresses?: SocketAddressResolver
): FetchLike {
  return (input, init = {}) =>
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
    stream: Readable.from(iterateWebStream(redirectResult.response.body)),
  };
}
