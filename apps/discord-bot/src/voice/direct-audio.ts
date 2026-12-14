// @effect-diagnostics nodeBuiltinImport:off -- @discordjs/voice plays a Node stream, and node:http names an HTTP status for the message.
import { STATUS_CODES } from "node:http";
import type { Readable } from "node:stream";

import { validatePublicHttpUrl } from "@avoid.quest/sources";
import type { PublicHttpUrlFailure } from "@avoid.quest/sources";
import { checkNodePublicHost } from "@avoid.quest/sources/node";
import { NodeStream } from "@effect/platform-node";
import { Cause, Effect } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";

import { runtime } from "../runtime.js";

type DirectAudioFailure =
  | PublicHttpUrlFailure
  | "hostname-resolution-failed"
  | "missing-location"
  | "too-many-redirects";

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
} as const satisfies Record<DirectAudioFailure, string>;

// @effect-diagnostics-next-line extendsNativeError:off -- thrown across plain async fetch/redirect boundary outside Effect
export class DirectAudioFetchError extends Error {
  readonly reason: DirectAudioFailure;
  readonly url: string;

  constructor(reason: DirectAudioFailure, url: string) {
    super(DIRECT_AUDIO_ERROR_MESSAGES[reason]);
    this.name = "DirectAudioFetchError";
    this.reason = reason;
    this.url = url;
  }
}

// @effect-diagnostics-next-line extendsNativeError:off -- thrown at the plain async playback boundary outside Effect
export class DirectAudioHeaderTimeoutError extends Error {
  constructor() {
    super("Direct audio header fetch timed out.");
    this.name = "DirectAudioHeaderTimeoutError";
  }
}

/** `client`, refusing a request, and each redirect hop, whose host is not public. */
function publicHostsOnly(client: HttpClient.HttpClient) {
  return HttpClient.transform(client, (response, request) => {
    const checked = validatePublicHttpUrl(request.url);
    if (!checked.ok) {
      return Effect.fail(
        new DirectAudioFetchError(checked.reason, request.url)
      );
    }
    return checkNodePublicHost(checked.parsed.hostname).pipe(
      Effect.mapError(
        (error) =>
          new DirectAudioFetchError(
            error._tag === "Blocked"
              ? "internal-address"
              : "hostname-resolution-failed",
            request.url
          )
      ),
      Effect.andThen(response)
    );
  });
}

/** `url`'s body, through at most five redirects that each reach a public host. */
export const openDirectAudio = Effect.fn("openDirectAudio")(function* (
  url: string
) {
  const client = (yield* HttpClient.HttpClient).pipe(
    publicHostsOnly,
    HttpClient.followRedirects(DIRECT_AUDIO_MAX_REDIRECTS)
  );
  const response = yield* (
    client
      .get(url, { headers: { "user-agent": DIRECT_AUDIO_USER_AGENT } })
      // Hops go through `followRedirects`, and so through `publicHostsOnly`.
      .pipe(
        Effect.provideService(FetchHttpClient.RequestInit, {
          redirect: "manual",
        })
      )
  );
  const resolvedUrl = response.request.url;
  const { location } = response.headers;
  if (response.status >= 300 && response.status < 400) {
    return yield* Effect.fail(
      location && !URL.canParse(location, resolvedUrl)
        ? new DirectAudioFetchError("invalid-url", location)
        : new DirectAudioFetchError(
            location ? "too-many-redirects" : "missing-location",
            resolvedUrl
          )
    );
  }
  if (response.status < 200 || response.status >= 300) {
    return yield* new Cause.UnknownError(
      response.status,
      `Direct audio fetch failed: ${response.status} ${STATUS_CODES[response.status] ?? ""}`
    );
  }
  const stream = yield* NodeStream.toReadable(response.stream);
  // Reading starts now, so destroying the stream cancels the response body.
  stream.read(0);
  return { resolvedUrl, stream } satisfies DirectAudioStream;
});

/** Opens `url` for playback; its headers have `headerFetchTimeoutMs`, the body has no limit. */
export async function fetchDirectAudioStream(
  url: string,
  {
    headerFetchTimeoutMs = DIRECT_AUDIO_HEADER_FETCH_TIMEOUT_MS,
    signal,
  }: { headerFetchTimeoutMs?: number; signal?: AbortSignal } = {}
): Promise<DirectAudioStream> {
  const timeout = AbortSignal.timeout(headerFetchTimeoutMs);
  try {
    return await runtime.runPromise(openDirectAudio(url), {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch (error) {
    signal?.throwIfAborted();
    if (timeout.aborted) {
      throw new DirectAudioHeaderTimeoutError();
    }
    throw error;
  }
}
