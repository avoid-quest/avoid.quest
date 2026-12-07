import { describe, expect, test } from "bun:test";

import { handleRadioBlackoutStreamRequest } from "./radio-blackout-stream";

describe("handleRadioBlackoutStreamRequest", () => {
  test("races primary HTTP MP3 Icecast mounts, streams the first success, and aborts losers", async () => {
    const requests: Request[] = [];
    const signals = new Map<string, AbortSignal | null | undefined>();
    const response = await handleRadioBlackoutStreamRequest(
      new Request("https://radio.example/api/radio-blackout-stream"),
      (input, init) => {
        const request = new Request(input, init);
        requests.push(request);
        signals.set(request.url, init?.signal);
        if (request.url === "http://s.streampunk.cc/blackout.mp3") {
          return new Promise(() => undefined);
        }
        return Promise.resolve(
          new Response(new Uint8Array([1, 2, 3]), {
            headers: { "Content-Type": "audio/mpeg" },
          })
        );
      }
    );

    expect(requests.map((request) => request.url).sort()).toEqual([
      "http://s.streampunk.cc/blackout.mp3",
      "http://zeppelin.streampunk.cc/_stream/blackout.mp3",
    ]);
    for (const request of requests) {
      expect(request.headers.get("Accept")).toContain("audio/mpeg");
      expect(request.headers.get("Icy-MetaData")).toBe("0");
    }
    expect(signals.get("http://s.streampunk.cc/blackout.mp3")?.aborted).toBe(
      true
    );
    expect(
      signals.get("http://zeppelin.streampunk.cc/_stream/blackout.mp3")?.aborted
    ).toBe(false);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("audio/mpeg");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(Array.from(new Uint8Array(await response.arrayBuffer()))).toEqual([
      1, 2, 3,
    ]);
  });

  test("falls back to the HTTP Ogg Icecast mounts when MP3 mounts fail", async () => {
    const urls: string[] = [];
    const response = await handleRadioBlackoutStreamRequest(
      new Request("https://radio.example/api/radio-blackout-stream"),
      (input, init) => {
        const request = new Request(input, init);
        urls.push(request.url);
        if (request.url.endsWith(".mp3")) {
          return Promise.resolve(new Response("Not Found", { status: 404 }));
        }
        if (request.url === "http://s.streampunk.cc/blackout.ogg") {
          return Promise.reject(new Error("primary ogg unavailable"));
        }
        return Promise.resolve(
          new Response(new Uint8Array([4, 5, 6]), {
            headers: { "Content-Type": "audio/ogg" },
          })
        );
      }
    );

    expect(urls.sort()).toEqual([
      "http://s.streampunk.cc/blackout.mp3",
      "http://s.streampunk.cc/blackout.ogg",
      "http://stream.radioblackout.org/blackout.ogg",
      "http://zeppelin.streampunk.cc/_stream/blackout.mp3",
    ]);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("audio/ogg");
    expect(Array.from(new Uint8Array(await response.arrayBuffer()))).toEqual([
      4, 5, 6,
    ]);
  });

  test("falls back to Ogg with audio/ogg default when primary MP3 mounts stall or return HTML", async () => {
    const response = await handleRadioBlackoutStreamRequest(
      new Request("https://radio.example/api/radio-blackout-stream"),
      (input, init) => {
        const request = new Request(input, init);
        if (request.url === "http://s.streampunk.cc/blackout.mp3") {
          return Promise.resolve(
            new Response("<html>error</html>", {
              headers: { "Content-Type": "text/html; charset=utf-8" },
              status: 200,
            })
          );
        }
        if (
          request.url === "http://zeppelin.streampunk.cc/_stream/blackout.mp3"
        ) {
          return new Promise<Response>((_, reject) => {
            init?.signal?.addEventListener(
              "abort",
              () => reject(new Error("aborted")),
              { once: true }
            );
          });
        }
        return Promise.resolve(new Response(new Uint8Array([7, 8])));
      },
      { primaryTimeoutMs: 15 }
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("audio/ogg");
    expect(Array.from(new Uint8Array(await response.arrayBuffer()))).toEqual([
      7, 8,
    ]);
  });

  test("answers HEAD without opening an upstream connection", async () => {
    let fetched = false;
    const response = await handleRadioBlackoutStreamRequest(
      new Request("https://radio.example/api/radio-blackout-stream", {
        method: "HEAD",
      }),
      () => {
        fetched = true;
        return Promise.resolve(new Response(null));
      }
    );

    expect(fetched).toBe(false);
    expect(response.status).toBe(200);
    expect(response.body).toBeNull();
    expect(response.headers.get("Content-Type")).toBe("audio/mpeg");
  });
});
