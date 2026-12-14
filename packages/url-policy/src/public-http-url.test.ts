// @effect-diagnostics globalDate:off -- bun:test fake time drives the plain Promise lookup cache.
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  setSystemTime,
  test,
} from "bun:test";

import {
  clearPublicHostnameResolutionCache,
  fetchPublicHttpUrlWithValidatedRedirects,
  validatePublicHttpUrl,
  validatePublicHttpUrlParam,
  resolvePublicHostnameWithDoh,
  validateResolvedPublicHttpUrl,
} from "./public-http-url";
import type { PublicHostnameResolver } from "./public-http-url";

function expectInternalAddress(url: string): void {
  expect(validatePublicHttpUrl(url)).toEqual({
    ok: false,
    reason: "internal-address",
  });
}

describe("validatePublicHttpUrl", () => {
  test("rejects normalized local hostnames", () => {
    expectInternalAddress("http://localhost./stream");
    expectInternalAddress("http://radio.localhost/stream");
    expectInternalAddress("https://radio.local./stream");
    expectInternalAddress(
      "https://metadata.google.internal./computeMetadata/v1"
    );
  });

  test("rejects private IPv4 addresses", () => {
    expectInternalAddress("http://127.0.0.1/stream");
    expectInternalAddress("http://10.0.0.1/stream");
    expectInternalAddress("http://172.16.0.1/stream");
    expectInternalAddress("http://172.31.255.255/stream");
    expectInternalAddress("http://192.168.1.1/stream");
    expectInternalAddress("http://169.254.169.254/latest/meta-data");
  });

  test("rejects private IPv6 and IPv4-mapped IPv6 addresses", () => {
    expectInternalAddress("http://[::1]/stream");
    expectInternalAddress("http://[fe80::1]/stream");
    expectInternalAddress("http://[fc00::1]/stream");
    expectInternalAddress("http://[::ffff:127.0.0.1]/stream");
    expectInternalAddress("http://[::ffff:7f00:1]/stream");
  });

  test("allows public HTTP URLs", () => {
    const result = validatePublicHttpUrl("https://radio.example/live.mp3");
    expect(result.ok).toBeTrue();
  });

  test("allows signed media URLs up to 4096 characters", () => {
    const prefix = "https://media.example/";
    const url = prefix + "x".repeat(4096 - prefix.length);

    expect(validatePublicHttpUrl(url).ok).toBeTrue();
  });

  test("rejects public HTTP URLs longer than 4096 characters", () => {
    const prefix = "https://media.example/";
    const url = prefix + "x".repeat(4097 - prefix.length);

    expect(validatePublicHttpUrl(url)).toEqual({
      ok: false,
      reason: "invalid-url",
    });
  });
});

describe("validatePublicHttpUrlParam", () => {
  test("keeps missing request parameters on the request validation path", () => {
    expect(validatePublicHttpUrlParam(null)).toEqual({
      ok: false,
      reason: "required",
    });
  });
});

describe("fetchPublicHttpUrlWithValidatedRedirects", () => {
  test("rejects hostnames that resolve to private addresses before fetching", async () => {
    const fetchImpl = mock(async () => {
      await Promise.resolve();
      throw new Error("Private resolved addresses should not be fetched");
    });
    const resolveHostname = mock(async () => ["127.0.0.1"]);

    await expect(
      fetchPublicHttpUrlWithValidatedRedirects({
        fetchImpl,
        resolveHostname,
        url: "https://radio.example/live.mp3",
      })
    ).resolves.toEqual({
      failure: {
        reason: "internal-address",
        url: "https://radio.example/live.mp3",
      },
      ok: false,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(resolveHostname).toHaveBeenCalledWith("radio.example", {
      signal: undefined,
    });
  });

  test("rejects redirect targets that resolve to private addresses before fetching them", async () => {
    const requestedUrls: string[] = [];
    const fetchImpl = mock(async (url: string) => {
      await Promise.resolve();
      requestedUrls.push(url);
      return Response.redirect("https://edge.example/live.mp3", 302);
    });
    const resolveHostname: PublicHostnameResolver = mock(async (hostname) =>
      hostname === "radio.example" ? ["93.184.216.34"] : ["10.0.0.1"]
    );

    await expect(
      fetchPublicHttpUrlWithValidatedRedirects({
        fetchImpl,
        resolveHostname,
        url: "https://radio.example/live.mp3",
      })
    ).resolves.toEqual({
      failure: {
        reason: "internal-address",
        url: "https://edge.example/live.mp3",
      },
      ok: false,
    });
    expect(requestedUrls).toEqual(["https://radio.example/live.mp3"]);
  });

  test("fails closed when hostname resolution returns no public addresses", async () => {
    const fetchImpl = mock(async () => {
      await Promise.resolve();
      throw new Error("Unresolved hostnames should not be fetched");
    });

    await expect(
      fetchPublicHttpUrlWithValidatedRedirects({
        fetchImpl,
        resolveHostname: async () => [],
        url: "https://radio.example/live.mp3",
      })
    ).resolves.toEqual({
      failure: {
        reason: "hostname-resolution-failed",
        url: "https://radio.example/live.mp3",
      },
      ok: false,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test("maps empty concrete fetch URLs to invalid URL without fetching", async () => {
    const fetchImpl = mock(async () => {
      await Promise.resolve();
      throw new Error("Empty public HTTP URLs should not be fetched");
    });

    await expect(
      fetchPublicHttpUrlWithValidatedRedirects({
        fetchImpl,
        url: "",
      })
    ).resolves.toEqual({
      failure: {
        reason: "invalid-url",
        url: "",
      },
      ok: false,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test("follows validated redirects and returns the final URL", async () => {
    const requestedUrls: string[] = [];
    const fetchImpl = mock(async (url: string) => {
      await Promise.resolve();
      requestedUrls.push(url);
      return url === "https://radio.example/start"
        ? new Response(null, { headers: { Location: "/final" }, status: 302 })
        : new Response("ok");
    });

    const result = await fetchPublicHttpUrlWithValidatedRedirects({
      fetchImpl,
      url: "https://radio.example/start",
    });

    expect(result).toMatchObject({
      ok: true,
      resolvedUrl: "https://radio.example/final",
    });
    expect(requestedUrls).toEqual([
      "https://radio.example/start",
      "https://radio.example/final",
    ]);
  });

  test("stops at the redirect hop limit", async () => {
    const fetchImpl = mock(async () => {
      await Promise.resolve();
      return Response.redirect("https://radio.example/next", 302);
    });

    await expect(
      fetchPublicHttpUrlWithValidatedRedirects({
        fetchImpl,
        maxRedirects: 0,
        url: "https://radio.example/start",
      })
    ).resolves.toEqual({
      failure: {
        reason: "too-many-redirects",
        url: "https://radio.example/start",
      },
      ok: false,
    });
  });
});

describe("validateResolvedPublicHttpUrl", () => {
  test("allows hostnames whose resolved addresses are public", async () => {
    const result = await validateResolvedPublicHttpUrl(
      "https://radio.example/live.mp3",
      {
        resolveHostname: async () => ["93.184.216.34"],
      }
    );

    expect(result.ok).toBeTrue();
  });
});

describe("resolvePublicHostnameWithDoh", () => {
  const originalFetch = globalThis.fetch;
  let answers: Record<string, { data: string; TTL?: number }[]>;
  let dohStatus: number;
  let dohQueries: string[];
  let queryDelayMs: number;
  let negativeTtl: number | null;

  beforeEach(() => {
    clearPublicHostnameResolutionCache();
    setSystemTime(new Date("2026-01-01T00:00:00Z"));
    answers = {};
    dohStatus = 200;
    dohQueries = [];
    queryDelayMs = 0;
    negativeTtl = 3600;
    globalThis.fetch = Object.assign(
      async (input: string | URL | Request) => {
        await Promise.resolve();
        const url = new URL(input instanceof Request ? input.url : input);
        const name = url.searchParams.get("name") ?? "";
        const type = url.searchParams.get("type") ?? "";
        dohQueries.push(`${name} ${type}`);
        if (queryDelayMs > 0) {
          setSystemTime(new Date(Date.now() + queryDelayMs));
        }
        if (dohStatus !== 200) {
          return new Response(null, { status: dohStatus });
        }
        const typeCode = type === "A" ? 1 : 28;
        const matching = (answers[name] ?? [])
          .filter((answer) => answer.data.includes(":") === (typeCode === 28))
          .map((answer) => ({ ...answer, type: typeCode }));
        // NODATA carries the zone's SOA, whose TTL is the negative TTL.
        return Response.json({
          Answer: matching,
          ...(matching.length === 0 && negativeTtl !== null
            ? { Authority: [{ TTL: negativeTtl, type: 6 }] }
            : {}),
          Status: 0,
        });
      },
      { preconnect: originalFetch.preconnect }
    );
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    setSystemTime();
    clearPublicHostnameResolutionCache();
  });

  test("answers repeat lookups from the cache without another query", async () => {
    answers["radio.example"] = [{ data: "93.184.216.34", TTL: 60 }];

    expect(await resolvePublicHostnameWithDoh("radio.example")).toEqual([
      "93.184.216.34",
    ]);
    expect(await resolvePublicHostnameWithDoh("RADIO.example.")).toEqual([
      "93.184.216.34",
    ]);
    expect(dohQueries).toEqual(["radio.example A", "radio.example AAAA"]);
  });

  test("expires entries after the smallest answer TTL", async () => {
    answers["radio.example"] = [
      { data: "93.184.216.34", TTL: 60 },
      { data: "2606:2800:220:1::1", TTL: 30 },
    ];

    await resolvePublicHostnameWithDoh("radio.example");
    setSystemTime(new Date("2026-01-01T00:00:29Z"));
    await resolvePublicHostnameWithDoh("radio.example");
    expect(dohQueries).toHaveLength(2);

    setSystemTime(new Date("2026-01-01T00:00:30Z"));
    await resolvePublicHostnameWithDoh("radio.example");
    expect(dohQueries).toHaveLength(4);
  });

  test("caps cache lifetime at five minutes", async () => {
    answers["radio.example"] = [{ data: "93.184.216.34", TTL: 86_400 }];

    await resolvePublicHostnameWithDoh("radio.example");
    setSystemTime(new Date("2026-01-01T00:04:59Z"));
    await resolvePublicHostnameWithDoh("radio.example");
    expect(dohQueries).toHaveLength(2);

    setSystemTime(new Date("2026-01-01T00:05:00Z"));
    await resolvePublicHostnameWithDoh("radio.example");
    expect(dohQueries).toHaveLength(4);
  });

  test("does not cache failed lookups", async () => {
    answers["radio.example"] = [{ data: "93.184.216.34", TTL: 60 }];
    dohStatus = 503;

    await expect(
      resolvePublicHostnameWithDoh("radio.example")
    ).rejects.toThrow();

    dohStatus = 200;
    expect(await resolvePublicHostnameWithDoh("radio.example")).toEqual([
      "93.184.216.34",
    ]);
    expect(dohQueries).toHaveLength(4);
  });

  test("counts an answer's TTL from when the lookup started", async () => {
    answers["radio.example"] = [{ data: "93.184.216.34", TTL: 60 }];
    queryDelayMs = 20_000;

    await resolvePublicHostnameWithDoh("radio.example");
    queryDelayMs = 0;
    setSystemTime(new Date("2026-01-01T00:00:59Z"));
    await resolvePublicHostnameWithDoh("radio.example");
    expect(dohQueries).toHaveLength(2);

    setSystemTime(new Date("2026-01-01T00:01:00Z"));
    await resolvePublicHostnameWithDoh("radio.example");
    expect(dohQueries).toHaveLength(4);
  });

  test("does not cache answers with a zero or missing TTL", async () => {
    answers["zero.example"] = [{ data: "93.184.216.34", TTL: 0 }];
    answers["none.example"] = [{ data: "93.184.216.35" }];

    for (const hostname of ["zero.example", "none.example"]) {
      await resolvePublicHostnameWithDoh(hostname);
      await resolvePublicHostnameWithDoh(hostname);
    }

    expect(dohQueries).toHaveLength(8);
  });

  test("keeps an answer no longer than a missing family's negative TTL", async () => {
    answers["radio.example"] = [{ data: "93.184.216.34", TTL: 300 }];
    negativeTtl = 30;

    await resolvePublicHostnameWithDoh("radio.example");
    setSystemTime(new Date("2026-01-01T00:00:29Z"));
    await resolvePublicHostnameWithDoh("radio.example");
    expect(dohQueries).toHaveLength(2);

    setSystemTime(new Date("2026-01-01T00:00:30Z"));
    await resolvePublicHostnameWithDoh("radio.example");
    expect(dohQueries).toHaveLength(4);
  });

  test("does not cache when a family's lifetime is unknown", async () => {
    answers["radio.example"] = [{ data: "93.184.216.34", TTL: 300 }];
    negativeTtl = null;

    await resolvePublicHostnameWithDoh("radio.example");
    await resolvePublicHostnameWithDoh("radio.example");

    expect(dohQueries).toHaveLength(4);
  });

  test("does not cache lookups without addresses", async () => {
    await resolvePublicHostnameWithDoh("radio.example");
    await resolvePublicHostnameWithDoh("radio.example");

    expect(dohQueries).toHaveLength(4);
  });

  test("keeps a private-address answer rejected while cached", async () => {
    answers["radio.example"] = [{ data: "10.0.0.1", TTL: 60 }];
    const expected = { ok: false, reason: "internal-address" } as const;

    expect(
      await validateResolvedPublicHttpUrl("https://radio.example/live.mp3")
    ).toEqual(expected);
    answers["radio.example"] = [{ data: "93.184.216.34", TTL: 60 }];
    expect(
      await validateResolvedPublicHttpUrl("https://radio.example/live.mp3")
    ).toEqual(expected);
    expect(dohQueries).toHaveLength(2);
  });

  test("evicts the oldest entry once 256 hostnames are cached", async () => {
    for (let index = 0; index <= 256; index += 1) {
      answers[`host-${index}.example`] = [{ data: "93.184.216.34", TTL: 60 }];
      await resolvePublicHostnameWithDoh(`host-${index}.example`);
    }
    expect(dohQueries).toHaveLength(514);

    await resolvePublicHostnameWithDoh("host-256.example");
    await resolvePublicHostnameWithDoh("host-1.example");
    expect(dohQueries).toHaveLength(514);

    await resolvePublicHostnameWithDoh("host-0.example");
    expect(dohQueries).toHaveLength(516);
  });
});
