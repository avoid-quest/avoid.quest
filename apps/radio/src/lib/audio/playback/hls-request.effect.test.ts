import { beforeEach, describe, expect, test, vi } from "vitest";

import { answerDns } from "@/lib/public-dns-fixture";

import { createValidatedHlsFetchSetup } from "./hls-request";

/** How each host resolves; a lookup that fails rejects its request. */
const hosts = new Map<string, readonly string[] | Error | "stall">();
/** How long a host's DNS answer takes; any other host answers at once. */
const answerDelays = new Map<string, number>();
const lookups: string[] = [];
// One stub for the file: the browser runtime keeps the first `fetch` it sees.
vi.stubGlobal("fetch", (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const host = url.searchParams.get("name") ?? "";
  if (url.searchParams.get("type") === "A") {
    lookups.push(host);
  }
  const answer = hosts.get(host);
  if (answer instanceof Error) {
    hosts.delete(host);
    return Promise.reject(answer);
  }
  const respond = () => answerDns(String(url), init, () => answer, 60);
  const delay = answerDelays.get(host);
  if (delay === undefined) {
    return respond();
  }
  // Answers late, or rejects when aborted first, as a real `fetch` does.
  return new Promise<void>((resolve, reject) => {
    setTimeout(resolve, delay);
    init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), {
      once: true,
    });
  }).then(respond);
});

beforeEach(() => {
  hosts.clear();
  answerDelays.clear();
  lookups.length = 0;
});

describe("createValidatedHlsFetchSetup", () => {
  test("preserves range requests while forcing safe fetch policy", async () => {
    hosts.set("range.example", ["93.184.216.34"]);
    const fetchSetup = createValidatedHlsFetchSetup({ credentials: "omit" });
    const controller = new AbortController();
    const { signal } = controller;
    const request = await fetchSetup(
      { url: "https://range.example/segment.ts" },
      {
        credentials: "include",
        headers: new Headers({ Range: "bytes=5-10" }),
        signal,
      }
    );

    expect(request.headers.get("Range")).toBe("bytes=5-10");
    expect(request.redirect).toBe("error");
    // The caller's signal still ends the request.
    controller.abort();
    expect(request.signal.aborted).toBe(true);
  });

  test("rejects every HLS request whose hostname resolves privately", async () => {
    hosts.set("private.example", ["127.0.0.1"]);
    const fetchSetup = createValidatedHlsFetchSetup();

    await expect(
      fetchSetup(
        { url: "https://private.example/nested.m3u8" },
        { headers: new Headers() }
      )
    ).rejects.toThrow("unsafe HLS resource URL");
  });

  test("reuses one host resolution across playlist and segment requests", async () => {
    hosts.set("reuse.example", ["93.184.216.34", "2606:2800:220:1::"]);
    const fetchSetup = createValidatedHlsFetchSetup();

    await fetchSetup(
      { url: "https://reuse.example/nested.m3u8" },
      { headers: new Headers() }
    );
    await fetchSetup(
      { url: "https://reuse.example/segment.ts" },
      { headers: new Headers() }
    );

    expect(lookups).toEqual(["reuse.example"]);
  });

  test("retries hostname resolution after an aborted lookup", async () => {
    hosts.set("retry.example", new DOMException("Aborted", "AbortError"));
    const fetchSetup = createValidatedHlsFetchSetup();

    await expect(
      fetchSetup(
        { url: "https://retry.example/live.m3u8" },
        { headers: new Headers() }
      )
    ).rejects.toThrow("unsafe HLS resource URL");
    await expect(
      fetchSetup(
        { url: "https://retry.example/live.m3u8" },
        { headers: new Headers() }
      )
    ).resolves.toBeInstanceOf(Request);
    expect(lookups).toEqual(["retry.example", "retry.example"]);
  });

  test("waits out a slow hostname answer, as main did", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    answerDelays.set("slow.example", 5300);
    const request = expect(
      createValidatedHlsFetchSetup()(
        { url: "https://slow.example/segment.ts" },
        { headers: new Headers(), signal: new AbortController().signal }
      )
    ).resolves.toBeInstanceOf(Request);
    await vi.advanceTimersByTimeAsync(5300);
    vi.useRealTimers();

    await request;
  });

  test("ends a hostname lookup only when hls.js aborts it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    hosts.set("stalled.example", "stall");
    const controller = new AbortController();
    const settled = vi.fn();
    const request = createValidatedHlsFetchSetup()(
      { url: "https://stalled.example/segment.ts" },
      { headers: new Headers(), signal: controller.signal }
    );
    request.then(settled, settled);
    await vi.advanceTimersByTimeAsync(60_000);
    vi.useRealTimers();
    expect(settled).not.toHaveBeenCalled();

    controller.abort();
    await expect(request).rejects.toThrow("unsafe HLS resource URL");
  });
});
