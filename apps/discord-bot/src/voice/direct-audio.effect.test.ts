// @effect-diagnostics nodeBuiltinImport:off -- node:dns answers stand in for real lookups of made-up hosts, and a node:http server sees what a request sends and when a body is cancelled.
import { promises as dns } from "node:dns";
import { createServer } from "node:http";
import type { IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";

import { NodeStream } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { vi } from "vitest";

import { runtime } from "../runtime.js";
import {
  DirectAudioFetchError,
  DirectAudioHeaderTimeoutError,
  fetchDirectAudioStream,
  openDirectAudio,
} from "./direct-audio.js";

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** An HTTP client whose every request `fetch` answers. */
function answeredBy(fetch: Fetch) {
  return FetchHttpClient.layer.pipe(
    Layer.provide(
      Layer.succeed(
        FetchHttpClient.Fetch,
        Object.assign(
          (input: string | URL | Request, init?: RequestInit) =>
            fetch(input instanceof Request ? input.url : String(input), init),
          {
            preconnect: () => undefined,
          }
        )
      )
    )
  );
}

/** Every host resolves to `address`. */
function resolveTo(address: string) {
  vi.spyOn(dns, "lookup").mockResolvedValue([
    { address, family: address.includes(":") ? 6 : 4 },
  ] as never);
}

/** `fetchDirectAudioStream` on a runtime whose client `fetch` answers. */
function runOn(fetch: Fetch) {
  vi.spyOn(runtime, "runPromise").mockImplementation(((
    effect: ReturnType<typeof openDirectAudio>,
    options?: { readonly signal?: AbortSignal }
  ) =>
    Effect.runPromise(
      Effect.provide(effect, answeredBy(fetch)),
      options
    )) as never);
}

function neverAnswers(_url: string, init?: RequestInit): Promise<Response> {
  return new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), {
      once: true,
    });
  });
}

/**
 * Effect's own `fetch` of a local server for every public URL. Each answer is
 * `status` with a body that never ends; `closed` settles once one is
 * cancelled, and `received` holds each request's headers.
 */
const streamingForever = Effect.fnUntraced(function* (status: number) {
  const fetch = yield* FetchHttpClient.Fetch;
  const closed = Promise.withResolvers<void>();
  const received: IncomingHttpHeaders[] = [];
  const server = createServer((request, response) => {
    received.push(request.headers);
    response.on("close", () => closed.resolve());
    response.writeHead(status);
    response.write("audio-bytes");
  });
  yield* Effect.acquireRelease(
    Effect.callback<void>((resume) => {
      server.listen(0, "127.0.0.1", () => resume(Effect.void));
    }),
    () =>
      Effect.sync(() => {
        server.closeAllConnections();
        server.close();
      })
  );
  const { port } = server.address() as AddressInfo;
  return {
    closed: closed.promise,
    fetch: ((url, init) =>
      fetch(
        `http://127.0.0.1:${port}${new URL(url).pathname}`,
        init
      )) satisfies Fetch,
    received,
  };
});

const basic = (credentials: string) =>
  `Basic ${Buffer.from(credentials).toString("base64")}`;

const readText = (stream: NodeJS.ReadableStream) =>
  NodeStream.fromReadable({ evaluate: () => stream as never }).pipe(
    Stream.decodeText(),
    Stream.mkString
  );

describe("openDirectAudio", () => {
  it.effect(
    "rejects direct private, localhost, link-local, and metadata URLs before fetching",
    () => {
      const fetch = vi.fn<Fetch>(() =>
        Promise.reject(
          new Error("Unsafe direct audio URLs should not be fetched")
        )
      );
      return Effect.gen(function* () {
        for (const url of [
          "http://127.0.0.1/live.mp3",
          "http://localhost/live.mp3",
          "http://169.254.169.254/latest/meta-data.mp3",
          "http://metadata.google.internal/live.mp3",
          "http://[fe80::1]/live.mp3",
        ]) {
          expect(yield* Effect.flip(openDirectAudio(url))).toMatchObject({
            reason: "internal-address",
            url,
          });
        }
        expect(fetch).not.toHaveBeenCalled();
      }).pipe(Effect.provide(answeredBy(fetch)));
    }
  );

  it.effect(
    "rejects hostnames that resolve to private addresses before fetching",
    () => {
      const fetch = vi.fn<Fetch>(() =>
        Promise.reject(
          new Error("Private resolved addresses should not be fetched")
        )
      );
      return Effect.gen(function* () {
        resolveTo("10.0.0.12");
        expect(
          yield* Effect.flip(openDirectAudio("https://audio.example/live.mp3"))
        ).toMatchObject({
          reason: "internal-address",
          url: "https://audio.example/live.mp3",
        });
        expect(fetch).not.toHaveBeenCalled();
      }).pipe(Effect.provide(answeredBy(fetch)));
    }
  );

  it.effect(
    "rejects redirects to internal addresses before fetching the target",
    () => {
      const requested: string[] = [];
      return Effect.gen(function* () {
        resolveTo("93.184.216.34");
        const error = yield* Effect.flip(
          openDirectAudio("https://audio.example/live.mp3")
        );
        expect(error).toBeInstanceOf(DirectAudioFetchError);
        expect(error).toMatchObject({
          reason: "internal-address",
          url: "http://127.0.0.1/live.mp3",
        });
        expect(requested).toEqual(["https://audio.example/live.mp3"]);
      }).pipe(
        Effect.provide(
          answeredBy((url) => {
            requested.push(url);
            return Promise.resolve(
              Response.redirect("http://127.0.0.1/live.mp3", 302)
            );
          })
        )
      );
    }
  );

  it.effect(
    "streams allowed public URLs after validated redirect resolution",
    () => {
      const initialUrl = "https://audio.example/live.mp3";
      const finalUrl = "https://cdn.example/live.mp3";
      const requested: string[] = [];
      const userAgents: (string | null)[] = [];
      return Effect.gen(function* () {
        resolveTo("93.184.216.34");
        const { resolvedUrl, stream } = yield* openDirectAudio(initialUrl);
        expect(resolvedUrl).toBe(finalUrl);
        expect(yield* readText(stream)).toBe("audio-bytes");
        expect(requested).toEqual([initialUrl, finalUrl]);
        expect(userAgents).toEqual([
          "avoid.quest-discord-bot/1.0",
          "avoid.quest-discord-bot/1.0",
        ]);
      }).pipe(
        Effect.provide(
          answeredBy((url, init) => {
            requested.push(url);
            userAgents.push(new Headers(init?.headers).get("user-agent"));
            return Promise.resolve(
              url === initialUrl
                ? Response.redirect(finalUrl, 302)
                : new Response("audio-bytes")
            );
          })
        )
      );
    }
  );

  it.effect(
    "sends each hop the credentials its own URL carries, as Node's request did",
    () => {
      const first = "https://us%40er:p%20w@audio.example/live.mp3";
      const relative = "https://us%40er:p%20w@audio.example/relative.mp3";
      // Each URL's Location.
      const locations: Readonly<Record<string, string>> = {
        [first]: "/relative.mp3",
        [relative]: "https://audio.example/absolute.mp3",
        "https://audio.example/absolute.mp3": "https://a:b@cdn.example/own.mp3",
        "https://a:b@cdn.example/own.mp3": "https://other.example/live.mp3",
      };
      const sent: [string, string | null][] = [];
      return Effect.gen(function* () {
        resolveTo("93.184.216.34");
        yield* openDirectAudio(first);
        expect(sent).toEqual([
          [first, basic("us@er:p w")],
          // A relative Location keeps the credentials,
          [relative, basic("us@er:p w")],
          // an absolute one, to the same origin or another, has only its own.
          ["https://audio.example/absolute.mp3", null],
          ["https://a:b@cdn.example/own.mp3", basic("a:b")],
          ["https://other.example/live.mp3", null],
        ]);
      }).pipe(
        Effect.provide(
          answeredBy((url, init) => {
            sent.push([url, new Headers(init?.headers).get("authorization")]);
            const location = locations[url];
            return Promise.resolve(
              location
                ? new Response(null, { headers: { location }, status: 302 })
                : new Response("audio-bytes")
            );
          })
        )
      );
    }
  );

  it.live("cancels the body of each response it refuses", () =>
    Effect.gen(function* () {
      resolveTo("93.184.216.34");
      for (const [status, refusal] of [
        [
          500,
          { message: "Direct audio fetch failed: 500 Internal Server Error" },
        ],
        [302, { reason: "missing-location" }],
      ] as const) {
        const server = yield* streamingForever(status);
        expect(
          yield* Effect.flip(
            openDirectAudio("https://audio.example/live.mp3").pipe(
              Effect.provide(answeredBy(server.fetch))
            )
          )
        ).toMatchObject(refusal);
        yield* Effect.promise(() => server.closed).pipe(
          Effect.timeout("1 second")
        );
      }
    })
  );

  it.live("reaches its host with no trace headers on the bot's runtime", () =>
    Effect.gen(function* () {
      resolveTo("93.184.216.34");
      const server = yield* streamingForever(200);
      // The bot's runtime, with a local server in place of its pinned client.
      const { stream } = yield* Effect.promise(() =>
        runtime.runPromise(
          openDirectAudio("https://audio.example/live.mp3").pipe(
            Effect.provide(answeredBy(server.fetch))
          )
        )
      );
      stream.destroy();
      expect(
        server.received.map((headers) =>
          ["b3", "traceparent", "tracestate"].filter((name) => name in headers)
        )
      ).toEqual([[]]);
    })
  );

  it.live(
    "returns a byte-mode stream and cancels the response body if destroyed before reading",
    () => {
      let cancelled = false;
      const body = new ReadableStream<Uint8Array>({
        cancel() {
          cancelled = true;
        },
      });
      return Effect.gen(function* () {
        resolveTo("93.184.216.34");
        const { stream } = yield* openDirectAudio(
          "https://audio.example/live.mp3"
        );
        expect(stream.readableObjectMode).toBe(false);
        stream.destroy();
        yield* Effect.sleep("5 millis");
        expect(cancelled).toBe(true);
      }).pipe(
        Effect.provide(answeredBy(() => Promise.resolve(new Response(body))))
      );
    }
  );
});

describe("fetchDirectAudioStream", () => {
  it.live("times out direct audio fetches before response headers arrive", () =>
    Effect.gen(function* () {
      resolveTo("93.184.216.34");
      const fetch = vi.fn<Fetch>(neverAnswers);
      runOn(fetch);
      const error = yield* Effect.promise(() =>
        fetchDirectAudioStream("https://audio.example/live.mp3", {
          headerFetchTimeoutMs: 1,
        }).catch((cause: unknown) => cause)
      );
      expect(error).toBeInstanceOf(DirectAudioHeaderTimeoutError);
      expect(fetch).toHaveBeenCalledTimes(1);
    })
  );

  it.live("clears the header timeout after response headers arrive", () =>
    Effect.gen(function* () {
      resolveTo("93.184.216.34");
      let headerSignal: AbortSignal | undefined;
      runOn((_url, init) => {
        headerSignal = init?.signal ?? undefined;
        // A live stream: its first bytes, and more to come.
        return Promise.resolve(
          new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(new TextEncoder().encode("audio-bytes"));
              },
            })
          )
        );
      });
      const { stream } = yield* Effect.promise(() =>
        fetchDirectAudioStream("https://audio.example/live.mp3", {
          headerFetchTimeoutMs: 1,
        })
      );
      yield* Effect.sleep("5 millis");
      expect(headerSignal?.aborted).toBe(false);
      expect(String(stream.read())).toBe("audio-bytes");
      stream.destroy();
    })
  );
});
