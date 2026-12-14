import { beforeEach, describe, expect, test, vi } from "vitest";

import { answerDns } from "@/lib/public-dns-fixture";

import { createValidatedHlsFetchSetup } from "./hls-request";

/** How each host resolves; a lookup that fails rejects its request. */
const hosts = new Map<string, readonly string[] | Error>();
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
  return answerDns(String(url), init, () => answer, 60);
});

beforeEach(() => {
  hosts.clear();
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
});
