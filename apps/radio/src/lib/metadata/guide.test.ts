import {
  afterEach,
  beforeEach,
  expect,
  jest,
  mock,
  setSystemTime,
  test,
} from "bun:test";

import { JSDOM } from "jsdom";

import { createRadioGuide } from "./guide";
import { testNetwork, testStore } from "./test-network";

const now = Date.parse("2026-10-23T12:30:00Z");
const nts = {
  results: ["1", "2"].map((channel_name) => ({
    channel_name,
    now: {
      broadcast_title: `Channel ${channel_name} show`,
      start_timestamp: "2026-10-23T12:00:00Z",
      end_timestamp: "2026-10-23T13:00:00Z",
    },
  })),
};

beforeEach(() => {
  setSystemTime(now);
});

afterEach(() => {
  jest.useRealTimers();
  setSystemTime();
});

test("public guide tolerates partial failures and caches without sessions", async () => {
  const { store } = testStore();
  const { calls, fetchImpl } = testNetwork((url) =>
    url.includes("nts.live")
      ? Response.json(nts)
      : new Response(null, { status: 503 })
  );
  const dependencies = { fetchImpl, store };
  const guide = createRadioGuide(dependencies);
  const firstResponse = await guide.handle();
  const secondResponse = await guide.handle();
  expect(firstResponse.headers.get("Content-Type")).toBe(
    "application/xml; charset=utf-8"
  );
  expect(firstResponse.headers.get("Cache-Control")).toBe(
    "public, max-age=300"
  );
  expect(firstResponse.headers.has("Set-Cookie")).toBe(false);
  const xml = await firstResponse.text();
  expect(await secondResponse.text()).toBe(xml);
  const dom = new JSDOM(xml, { contentType: "text/xml" });
  expect(dom.window.document.querySelectorAll("channel")).toHaveLength(10);
  expect(dom.window.document.querySelectorAll("programme")).toHaveLength(2);
  const coldRequests = calls.length;
  // 8 schedule-enabled stations + Cashmere /api/live-info fallback + HKCR speculative replay probe on 503.
  expect(coldRequests).toBeLessThanOrEqual(10);
  await guide.handle();
  expect(calls).toHaveLength(coldRequests);
  setSystemTime(now + 299_000);
  const anotherWorker = createRadioGuide(dependencies);
  const another = await anotherWorker.handle();
  expect(another.headers.get("Cache-Control")).toBe("public, max-age=1");
  expect(calls).toHaveLength(coldRequests);
  setSystemTime(now + 300_001);
  await anotherWorker.handle();
  expect(calls.length).toBeGreaterThan(coldRequests);
  dom.window.close();
});

test("slow providers have a hard deadline and at most three concurrent fetches", async () => {
  jest.useFakeTimers();
  let active = 0;
  let maximum = 0;
  let aborted = 0;
  const { fetchImpl } = testNetwork(
    (_url, init) =>
      new Promise((_resolve, reject) => {
        active += 1;
        maximum = Math.max(maximum, active);
        init?.signal?.addEventListener(
          "abort",
          () => {
            active -= 1;
            aborted += 1;
            reject(new DOMException("Aborted", "AbortError"));
          },
          { once: true }
        );
      })
  );
  const guide = createRadioGuide({
    fetchImpl,
    providerTimeoutMs: 30,
    timeoutMs: 45,
  });
  const answered = mock();
  const answer = guide.handle();
  void answer.then(answered);
  await jest.advanceTimersByTimeAsync(44);
  expect(answered).not.toHaveBeenCalled();
  await jest.advanceTimersByTimeAsync(1);
  expect(answered).toHaveBeenCalledTimes(1);
  const response = await answer;
  const xml = await response.text();
  expect(maximum).toBe(3);
  expect(active).toBe(0);
  expect(aborted).toBeGreaterThanOrEqual(3);
  expect(xml.match(/<channel /gu)).toHaveLength(10);
});

test("oversized and stalled bodies are cancelled while other channels remain available", async () => {
  let cancelled = 0;
  const { fetchImpl } = testNetwork((url) => {
    if (url.includes("nts.live")) {
      return Response.json(nts);
    }
    if (url.includes("radio.syg.ma")) {
      return Promise.resolve(
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new Uint8Array(1024 * 1024 + 1));
              controller.close();
            },
            cancel() {
              cancelled += 1;
            },
          }),
          { headers: { "content-length": String(1024 * 1024 + 1) } }
        )
      );
    }
    if (url.includes("x.resonance.fm")) {
      // No Content-Length: the limit has to hold while the body streams.
      let sent = false;
      return Promise.resolve(
        new Response(
          new ReadableStream({
            pull(controller) {
              if (sent) {
                controller.enqueue(new Uint8Array(1));
                controller.close();
                return;
              }
              sent = true;
              controller.enqueue(new Uint8Array(1024 * 1024 + 1));
            },
            cancel() {
              cancelled += 1;
            },
          })
        )
      );
    }
    if (url.includes("strapi.lyl.live")) {
      return Promise.resolve(
        new Response(
          new ReadableStream({
            cancel() {
              cancelled += 1;
            },
          })
        )
      );
    }
    return new Response(null, { status: 503 });
  });
  const response = await createRadioGuide({
    fetchImpl,
    providerTimeoutMs: 30,
    timeoutMs: 200,
  }).handle();
  const xml = await response.text();
  expect(cancelled).toBe(3);
  expect(xml.match(/<programme /gu)).toHaveLength(2);
});

test("guide retrieval still blocks private redirects", async () => {
  const { calls, fetchImpl } = testNetwork(() =>
    Response.redirect("http://127.0.0.1/private", 302)
  );
  const response = await createRadioGuide({
    fetchImpl,
  }).handle();
  const xml = await response.text();
  expect(calls.some((url) => url.includes("127.0.0.1"))).toBe(false);
  expect(xml).not.toContain("<programme ");
  expect(xml.match(/<channel /gu)).toHaveLength(10);
});

test("cold guide build fetches the shared NTS live feed once for both channels", async () => {
  // It answers once another station is asked, so after both channels have asked.
  const others = Promise.withResolvers<void>();
  const { calls, fetchImpl } = testNetwork(async (url) => {
    if (url !== "https://www.nts.live/api/v2/live") {
      others.resolve();
      return new Response(null, { status: 503 });
    }
    await others.promise;
    return Response.json(nts);
  });
  const response = await createRadioGuide({ fetchImpl }).handle();
  const xml = await response.text();
  expect(calls.filter((url) => url.includes("nts.live"))).toEqual([
    "https://www.nts.live/api/v2/live",
  ]);
  expect(xml).toContain("Channel 1 show");
  expect(xml).toContain("Channel 2 show");
});
