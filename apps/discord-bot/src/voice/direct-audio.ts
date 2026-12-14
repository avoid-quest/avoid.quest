// @effect-diagnostics nodeBuiltinImport:off -- @discordjs/voice plays a Node stream, and node:http names an HTTP status for the message.
import { STATUS_CODES } from "node:http";
import type { Readable } from "node:stream";

import { validatePublicHttpUrl } from "@avoid.quest/sources";
import type { PublicHttpUrlFailure } from "@avoid.quest/sources";
import { checkNodePublicHost } from "@avoid.quest/sources/node";
import { NodeStream } from "@effect/platform-node";
import { Cause, Effect, Exit, Schema, Scope, Stream } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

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

export class DirectAudioFetchError extends Schema.TaggedError<DirectAudioFetchError>()(
  "DirectAudioFetchError",
  {
    reason: Schema.declare(
      (value: unknown): value is DirectAudioFailure => typeof value === "string"
    ),
    url: Schema.String,
  }
) {
  override readonly message = DIRECT_AUDIO_ERROR_MESSAGES[this.reason];
}

export class DirectAudioHeaderTimeoutError extends Schema.TaggedError<DirectAudioHeaderTimeoutError>()(
  "DirectAudioHeaderTimeoutError",
  {}
) {
  override readonly message = "Direct audio header fetch timed out.";
}

/** `client`, refusing a request, and each redirect hop, whose host is not public. */
function publicHostsOnly(client: HttpClient.HttpClient) {
  return HttpClient.transform(client, (response, request) => {
    const checked = validatePublicHttpUrl(request.url);
    if (!checked.ok) {
      return Effect.fail(
        new DirectAudioFetchError({ reason: checked.reason, url: request.url })
      );
    }
    return checkNodePublicHost(checked.parsed.hostname).pipe(
      Effect.mapError(
        (error) =>
          new DirectAudioFetchError({
            reason:
              error._tag === "Blocked"
                ? "internal-address"
                : "hostname-resolution-failed",
            url: request.url,
          })
      ),
      Effect.andThen(response)
    );
  });
}

/**
 * `client`, sending each hop the credentials its own URL carries as Basic
 * authentication, as Node's `http.request` does; Undici drops them. Below
 * `followRedirects`, so a hop's header never reaches the next hop.
 */
function urlCredentialsAsBasicAuth(client: HttpClient.HttpClient) {
  return HttpClient.makeWith(
    (request) =>
      client.postprocess(
        Effect.map(request, (hop) => {
          const { password, username } = new URL(hop.url);
          return username || password
            ? HttpClientRequest.basicAuth(
                hop,
                decodeURIComponent(username),
                decodeURIComponent(password)
              )
            : hop;
        })
      ),
    client.preprocess
  );
}

/** `url`'s body, through at most five redirects that each reach a public host. */
export const openDirectAudio = Effect.fn("openDirectAudio")(function* (
  url: string
) {
  const client = (yield* HttpClient.HttpClient).pipe(
    urlCredentialsAsBasicAuth,
    publicHostsOnly,
    HttpClient.followRedirects(DIRECT_AUDIO_MAX_REDIRECTS),
    HttpClient.withScope
  );
  // Owns the response: closed when it is refused, or else when the stream is.
  const scope = yield* Scope.make();
  return yield* Effect.gen(function* () {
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
      return yield* location && !URL.canParse(location, resolvedUrl)
        ? new DirectAudioFetchError({ reason: "invalid-url", url: location })
        : new DirectAudioFetchError({
            reason: location ? "too-many-redirects" : "missing-location",
            url: resolvedUrl,
          });
    }
    if (response.status < 200 || response.status >= 300) {
      return yield* new Cause.UnknownError(
        response.status,
        `Direct audio fetch failed: ${response.status} ${STATUS_CODES[response.status] ?? ""}`
      );
    }
    const stream = yield* NodeStream.toReadable(
      Stream.ensuring(response.stream, Scope.close(scope, Exit.void))
    );
    // Reading starts now, so destroying the stream cancels the response body.
    stream.read(0);
    return { resolvedUrl, stream } satisfies DirectAudioStream;
  }).pipe(
    Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause))),
    Scope.provide(scope)
  );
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
