// @effect-diagnostics nodeBuiltinImport:off -- a node:http server sees what each request sends.
import { createServer } from "node:http";
import type { IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";

import { Bandcamp } from "@avoid.quest/sources/bandcamp";
import { Radio } from "@avoid.quest/sources/radio";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { vi } from "vitest";

import { BANDCAMP_RELAY_BASE_URLS } from "./bandcamp-relays";
import { answerDns } from "./public-dns-fixture";
import { runtime } from "./worker-runtime";

const [RELAY] = BANDCAMP_RELAY_BASE_URLS;
const PAGE_URL = "https://burial.bandcamp.com/track/relay-fixture";

function requestUrl(input: RequestInfo | URL): string {
  return input instanceof Request ? input.url : String(input);
}

it.effect("a Bandcamp rate limit is answered through the relay", () =>
  Effect.gen(function* () {
    const sent: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = requestUrl(input);
      sent.push(url);
      return Promise.resolve(
        url.startsWith(RELAY)
          ? Response.json({
              auto: {
                results: [
                  {
                    band_name: "Burial",
                    id: 1,
                    item_url_path:
                      "https://burial.bandcamp.com/track/archangel",
                    name: "Archangel",
                    type: "t",
                  },
                ],
              },
            })
          : new Response(null, { status: 429 })
      );
    });
    const page = yield* Effect.promise(() =>
      runtime.runPromise(
        Bandcamp.Bandcamp.use((bandcamp) => bandcamp.search("relay fixture"))
      )
    );
    expect(page.items.map((item) => item.title)).toEqual(["Archangel"]);
    expect(sent.some((url) => url.startsWith(RELAY))).toBe(true);
  })
);

it.effect(
  "a challenged page no relay answers fails as the direct request did",
  () =>
    Effect.gen(function* () {
      const sent: string[] = [];
      vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
        sent.push(requestUrl(input));
        return Promise.resolve(new Response("Forbidden", { status: 403 }));
      });
      const load = Effect.flip(
        Bandcamp.Bandcamp.use((bandcamp) => bandcamp.get(PAGE_URL))
      );
      const relayed = yield* Effect.promise(() => runtime.runPromise(load));
      expect(sent).toContain(`${RELAY}${PAGE_URL}`);
      const direct = yield* Effect.promise(() =>
        runtime.runPromise(
          load.pipe(Effect.provideService(Bandcamp.Relays, []))
        )
      );
      expect({ message: relayed.message, tag: relayed._tag }).toEqual({
        message: direct.message,
        tag: direct._tag,
      });
    })
);

it.live("a metadata lookup reaches its host with no trace headers", () =>
  Effect.gen(function* () {
    const received: IncomingHttpHeaders[] = [];
    const server = createServer((request, response) => {
      received.push(request.headers);
      response.end();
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
    const fetch = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = requestUrl(input);
      // Every host resolves to a public address, and is this local server.
      return (
        answerDns(url, init) ??
        fetch(`http://127.0.0.1:${port}${new URL(url).pathname}`, init)
      );
    });
    yield* Effect.promise(() =>
      runtime.runPromise(
        Radio.Radio.use((radio) =>
          radio.getLiveStatus("https://trace.example/live")
        ).pipe(Effect.exit)
      )
    );
    expect(received).not.toEqual([]);
    expect(
      received.flatMap((headers) =>
        ["b3", "traceparent", "tracestate"].filter((name) => name in headers)
      )
    ).toEqual([]);
  })
);
