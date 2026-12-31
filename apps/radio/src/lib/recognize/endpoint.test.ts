import { beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";

import { AudioRecognizeError } from "@avoid.quest/media";
import type { RecognizedSong } from "@avoid.quest/media/recognize";
import { Effect } from "effect";

type EndpointModule = typeof import("./endpoint");
let handleRecognizeRequest: EndpointModule["handleRecognizeRequest"];
type Lookup = Parameters<EndpointModule["handleRecognizeRequest"]>[2] extends
  | { lookup: infer L }
  | undefined
  ? L
  : never;

beforeAll(async () => {
  ({ handleRecognizeRequest } = await import("./endpoint"));
});

const ORIGIN = "https://radio.test";
const VALID_URI = `data:audio/vnd.shazam.sig;base64,${"QUJD".repeat(64)}`;
const SONG: RecognizedSong = {
  artist: "Artist",
  provider: "shazam",
  title: "Song",
  url: "https://www.shazam.com/track/1",
};

let limitMock = mock((_options: { key: string }) =>
  Promise.resolve({ success: true })
);
let lookupMock = mock<Lookup>(() => Effect.succeed(SONG));

beforeEach(() => {
  limitMock = mock((_options: { key: string }) =>
    Promise.resolve({ success: true })
  );
  lookupMock = mock<Lookup>(() => Effect.succeed(SONG));
});

function makeRequest(
  init: {
    body?: BodyInit | null;
    headers?: Record<string, string>;
    method?: string;
    signal?: AbortSignal;
  } = {}
): Request {
  return new Request(`${ORIGIN}/api/recognize`, {
    body:
      init.body === undefined
        ? JSON.stringify({ sampleMs: 5000, uri: VALID_URI })
        : init.body,
    headers: {
      "cf-connecting-ip": "203.0.113.10",
      "content-type": "application/json",
      origin: ORIGIN,
      ...init.headers,
    },
    method: init.method ?? "POST",
    signal: init.signal,
  });
}

function call(request: Request, bodyTimeoutMs?: number) {
  return handleRecognizeRequest(
    request,
    { "recognize-rate-limit": { limit: limitMock } },
    { bodyTimeoutMs, lookup: lookupMock }
  );
}

async function expectProblem(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const body: { code: string; message: string } = await response.json();
  expect(body.code).toBe(code);
  return body;
}

describe("handleRecognizeRequest", () => {
  test("returns the match for a valid signature", async () => {
    const response = await call(makeRequest());

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ match: SONG, ok: true });
    expect(limitMock).toHaveBeenCalledWith({
      key: "recognize:ip:203.0.113.10",
    });
    expect(lookupMock).toHaveBeenCalledTimes(1);
    const [signature, options] = lookupMock.mock.calls[0] ?? [];
    expect(signature).toEqual({ sampleMs: 5000, uri: VALID_URI });
    expect(options).toEqual({ timeoutMs: 12_000 });
  });

  test("returns a null match when nothing matched", async () => {
    lookupMock = mock<Lookup>(() => Effect.succeed(null));
    const response = await call(makeRequest());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ match: null, ok: true });
  });

  test.each(["GET", "PUT", "PATCH", "DELETE", "OPTIONS"])(
    "rejects %s with 405 before rate limiting",
    async (method) => {
      const response = await call(
        makeRequest({
          body: method === "GET" ? null : undefined,
          method,
        })
      );

      await expectProblem(response, 405, "METHOD_NOT_ALLOWED");
      expect(response.headers.get("allow")).toBe("POST");
      expect(limitMock).not.toHaveBeenCalled();
    }
  );

  test("HEAD is rejected with 405 too", async () => {
    const response = await call(makeRequest({ body: null, method: "HEAD" }));

    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  test("rejects non-JSON bodies with 415", async () => {
    const response = await call(
      makeRequest({ headers: { "content-type": "text/plain" } })
    );

    await expectProblem(response, 415, "UNSUPPORTED_MEDIA_TYPE");
    expect(lookupMock).not.toHaveBeenCalled();
  });

  test("accepts a JSON content type with parameters", async () => {
    const response = await call(
      makeRequest({
        headers: { "content-type": "application/json; charset=utf-8" },
      })
    );

    expect(response.status).toBe(200);
  });

  test.each([
    ["a foreign Origin", { origin: "https://evil.test" }],
    ["a missing Origin", { origin: "" }],
    ["Sec-Fetch-Site: same-site", { "sec-fetch-site": "same-site" }],
    ["Sec-Fetch-Site: cross-site", { "sec-fetch-site": "cross-site" }],
    ["Sec-Fetch-Site: none", { "sec-fetch-site": "none" }],
  ] as [string, Record<string, string>][])(
    "rejects %s with 403",
    async (_label, headers) => {
      const request = makeRequest({ headers });
      if (headers.origin === "") {
        request.headers.delete("origin");
      }
      const response = await call(request);

      await expectProblem(response, 403, "RECOGNIZE_CROSS_ORIGIN");
      expect(limitMock).not.toHaveBeenCalled();
      expect(lookupMock).not.toHaveBeenCalled();
    }
  );

  test.each([
    ["absent", {}],
    ["same-origin", { "sec-fetch-site": "same-origin" }],
    ["padded upper-case same-origin", { "sec-fetch-site": " Same-Origin " }],
  ])(
    "allows a matching Origin with Sec-Fetch-Site %s",
    async (_label, headers) => {
      const response = await call(makeRequest({ headers }));

      expect(response.status).toBe(200);
    }
  );

  test("rejects a declared oversized body with 413", async () => {
    const response = await call(
      makeRequest({ headers: { "content-length": String(33 * 1024) } })
    );

    await expectProblem(response, 413, "RECOGNIZE_BODY_TOO_LARGE");
    expect(limitMock).not.toHaveBeenCalled();
  });

  test("rejects an oversized streamed body with 413", async () => {
    const response = await call(makeRequest({ body: "x".repeat(33 * 1024) }));

    await expectProblem(response, 413, "RECOGNIZE_BODY_TOO_LARGE");
    expect(lookupMock).not.toHaveBeenCalled();
  });

  test.each([
    ["malformed JSON", "{"],
    ["a missing uri", JSON.stringify({ sampleMs: 5000 })],
    [
      "a wrong prefix",
      JSON.stringify({
        sampleMs: 5000,
        uri: VALID_URI.replace("vnd.shazam.sig", "mpeg"),
      }),
    ],
    [
      "invalid base64",
      JSON.stringify({ sampleMs: 5000, uri: `${VALID_URI}*` }),
    ],
    [
      "an empty payload",
      JSON.stringify({
        sampleMs: 5000,
        uri: "data:audio/vnd.shazam.sig;base64,",
      }),
    ],
    [
      "non-canonical base64 trailing bits",
      JSON.stringify({
        sampleMs: 5000,
        uri: "data:audio/vnd.shazam.sig;base64,QUJDAZ==",
      }),
    ],
    [
      "base64 with whitespace",
      JSON.stringify({
        sampleMs: 5000,
        uri: "data:audio/vnd.shazam.sig;base64,QUJD QUJD",
      }),
    ],
    [
      "base64 without padding",
      JSON.stringify({
        sampleMs: 5000,
        uri: "data:audio/vnd.shazam.sig;base64,QUJDQQ",
      }),
    ],
    [
      "an overlong uri",
      JSON.stringify({
        sampleMs: 5000,
        uri: `data:audio/vnd.shazam.sig;base64,${"A".repeat(24 * 1024)}`,
      }),
    ],
    ["a short sample", JSON.stringify({ sampleMs: 999, uri: VALID_URI })],
    ["a long sample", JSON.stringify({ sampleMs: 15_001, uri: VALID_URI })],
    ["a string sample", JSON.stringify({ sampleMs: "5000", uri: VALID_URI })],
    [
      "extra fields",
      JSON.stringify({ extra: true, sampleMs: 5000, uri: VALID_URI }),
    ],
  ])("rejects %s with 400", async (_label, body) => {
    const response = await call(makeRequest({ body }));

    await expectProblem(response, 400, "RECOGNIZE_INVALID_REQUEST");
    expect(lookupMock).not.toHaveBeenCalled();
  });

  test.each([
    ["the signature", '{"sampleMs":5000,"uri":"', '"}'],
    [
      "a field that is sent again",
      '{"uri":"',
      `","sampleMs":5000,"uri":"${VALID_URI}"}`,
    ],
  ])("rejects broken UTF-8 in %s with 400", async (_label, before, after) => {
    const response = await call(
      makeRequest({ body: new Blob([before, new Uint8Array([0xff]), after]) })
    );

    await expectProblem(response, 400, "RECOGNIZE_INVALID_REQUEST");
    expect(lookupMock).not.toHaveBeenCalled();
  });

  test("rejects a body that breaks off with 400", async () => {
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(new Error("connection lost"));
      },
    });
    const response = await call(makeRequest({ body }));

    await expectProblem(response, 400, "RECOGNIZE_INVALID_REQUEST");
    expect(lookupMock).not.toHaveBeenCalled();
  });

  test("accepts the shortest canonical base64 payload", async () => {
    const uri = "data:audio/vnd.shazam.sig;base64,AA==";
    const response = await call(
      makeRequest({ body: JSON.stringify({ sampleMs: 5000, uri }) })
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const [signature] = lookupMock.mock.calls[0] ?? [];
    expect(signature).toEqual({ sampleMs: 5000, uri });
  });

  test("returns 429 with Retry-After when rate limited", async () => {
    limitMock = mock((_options: { key: string }) =>
      Promise.resolve({
        success: false,
      })
    );
    const response = await call(makeRequest());

    await expectProblem(response, 429, "RATE_LIMITED");
    expect(response.headers.get("retry-after")).toBe("60");
    expect(lookupMock).not.toHaveBeenCalled();
  });

  test("refuses when only the limiter other routes share is bound", async () => {
    const shared = { limit: () => Promise.resolve({ success: true }) };
    const env: object = { "proxy-rate-limit": shared };
    const response = await handleRecognizeRequest(makeRequest(), env, {
      lookup: lookupMock,
    });

    await expectProblem(response, 429, "RATE_LIMITED");
    expect(lookupMock).not.toHaveBeenCalled();
  });

  test("fails closed when the rate limiter throws", async () => {
    limitMock = mock((_options: { key: string }) => {
      return Promise.reject(new Error("binding down"));
    });
    const response = await call(makeRequest());

    expect(response.status).toBe(429);
    expect(lookupMock).not.toHaveBeenCalled();
  });

  test.each([
    ["TIMEOUT", true, 504, "RECOGNIZE_TIMEOUT"],
    ["RATE_LIMITED", true, 429, "RECOGNIZE_UPSTREAM_RATE_LIMITED"],
    ["PROVIDER", true, 502, "RECOGNIZE_PROVIDER_ERROR"],
    ["PROVIDER", false, 502, "RECOGNIZE_PROVIDER_ERROR"],
    ["INVALID_SIGNATURE", false, 400, "RECOGNIZE_INVALID_REQUEST"],
  ] as const)(
    "maps upstream %s (retryable %p) to %i",
    async (code, retryable, status, problemCode) => {
      const upstreamMessage = "upstream secret detail";
      lookupMock = mock<Lookup>(() =>
        Effect.fail(
          new AudioRecognizeError({ code, message: upstreamMessage, retryable })
        )
      );
      const response = await call(makeRequest());

      const body = await expectProblem(response, status, problemCode);
      expect(JSON.stringify(body)).not.toContain(upstreamMessage);
      if (status === 429) {
        expect(response.headers.get("retry-after")).toBe("60");
      }
    }
  );

  test("hides defects behind a generic 500", async () => {
    lookupMock = mock<Lookup>(() => Effect.die(new Error("stack secret")));
    const response = await call(makeRequest());

    expect(response.status).toBe(500);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).not.toContain("stack secret");
  });

  test("returns 499 when the client aborts the lookup", async () => {
    const controller = new AbortController();
    lookupMock = mock<Lookup>(() =>
      Effect.sync(() => controller.abort()).pipe(Effect.andThen(Effect.never))
    );
    const response = await call(makeRequest({ signal: controller.signal }));

    await expectProblem(response, 499, "RECOGNIZE_ABORTED");
  });

  test("returns 499 and looks nothing up when the client already left", async () => {
    const response = await call(makeRequest({ signal: AbortSignal.abort() }));

    await expectProblem(response, 499, "RECOGNIZE_ABORTED");
    expect(lookupMock).not.toHaveBeenCalled();
  });

  test("returns 499 and cancels a stalled body when the client aborts", async () => {
    const { body, cancel, stalled } = stalledBody();
    const controller = new AbortController();
    const request = makeRequest({ body, signal: controller.signal });
    const answer = call(request);
    await stalled;
    controller.abort();
    const response = await answer;

    await expectProblem(response, 499, "RECOGNIZE_ABORTED");
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(request.body?.locked).toBe(false);
    expect(lookupMock).not.toHaveBeenCalled();
  });

  test("returns 413 and cancels the rest once a body grows too large", async () => {
    const { body, cancel } = stalledBody(" ".repeat(32 * 1024 + 1));
    const request = makeRequest({ body });
    const response = await call(request);

    await expectProblem(response, 413, "RECOGNIZE_BODY_TOO_LARGE");
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(request.body?.locked).toBe(false);
  });

  test("returns 408 and cancels a stalled body after the deadline", async () => {
    const { body, cancel } = stalledBody();
    const request = makeRequest({ body });
    const response = await call(request, 20);

    await expectProblem(response, 408, "RECOGNIZE_BODY_TIMEOUT");
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(request.body?.locked).toBe(false);
    expect(lookupMock).not.toHaveBeenCalled();
  });
});

/** A body that sends a partial chunk, then never ends. */
function stalledBody(chunk = '{"sampleMs":') {
  const cancel = mock((_reason?: unknown) => undefined);
  const { promise: stalled, resolve: stall } = Promise.withResolvers<void>();
  const body = new ReadableStream<Uint8Array>({
    cancel,
    // The first chunk has been read, and the next one is waited for.
    pull: () => stall(),
    start(controller) {
      controller.enqueue(new TextEncoder().encode(chunk));
    },
  });
  return { body, cancel, stalled };
}
