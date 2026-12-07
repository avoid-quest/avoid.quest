import { afterEach, expect, mock, spyOn, test } from "bun:test";

import { cacheMetadata, DIRECTORY_SEARCH_TTL } from "@/lib/metadata/cache";
import { createMetadataCacheFixture } from "@/lib/metadata/cache-test-fixture";

import {
  getCachedRadioGardenItem,
  searchCachedRadioBrowser,
  searchCachedRadioGarden,
} from "./directory-cache";

const originalFetch = globalThis.fetch;
const fetchTarget: {
  fetch: (
    input: string | URL | Request,
    init?: RequestInit
  ) => Promise<Response>;
} = globalThis;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

const UUID_VALID = "11111111-1111-4111-8111-111111111111";
const UUID_PRIVATE = "22222222-2222-4222-8222-222222222222";
const UUID_SIGNED = "33333333-3333-4333-8333-333333333333";
const UUID_PUBLIC = "44444444-4444-4444-8444-444444444444";
const UUID_ATTRIBUTED = "55555555-5555-4555-8555-555555555555";
const UUID_DNS = "66666666-6666-4666-8666-666666666666";
const UUID_PUBLIC_IP = "77777777-7777-4777-8777-777777777777";
const UUID_STATION = "88888888-8888-4888-8888-888888888888";

test("Radio Garden shares station attributes but resolves playback on every request", async () => {
  const { cache, entries, put } = createMetadataCacheFixture();
  let attributes = 0;
  let streams = 0;
  spyOn(fetchTarget, "fetch").mockImplementation((input) => {
    if (String(input).includes("/listen/")) {
      streams += 1;
      return Promise.resolve(
        new Response(null, {
          headers: { location: `https://audio.example/live?token=${streams}` },
          status: 302,
        })
      );
    }
    attributes += 1;
    return Promise.resolve(
      Response.json({
        data: {
          country: { title: "Italy" },
          id: "station",
          place: { id: "city", title: "Rome" },
          title: "Station",
          url: "/listen/station/station",
        },
      })
    );
  });
  expect(await getCachedRadioGardenItem(cache, "station")).toMatchObject({
    streamUrl: "https://audio.example/live?token=1",
    success: true,
  });
  expect(await getCachedRadioGardenItem(cache, "station")).toMatchObject({
    streamUrl: "https://audio.example/live?token=2",
    success: true,
  });
  expect(attributes).toBe(1);
  expect(streams).toBe(2);
  expect(put.mock.calls[0]?.[2]).toEqual({ expirationTtl: 86_400 });
  expect([...entries.values()].join(",")).not.toContain("token=");
});

test("Radio Garden caches empty searches but retries upstream failures", async () => {
  const { cache, put } = createMetadataCacheFixture();
  const fetchMock = spyOn(fetchTarget, "fetch").mockResolvedValue(
    new Response(null, { status: 503 })
  );
  await expect(searchCachedRadioGarden(cache, "empty")).rejects.toThrow();
  expect(put).not.toHaveBeenCalled();
  fetchMock.mockImplementation(() =>
    Promise.resolve(Response.json({ hits: { hits: [] } }))
  );
  expect(await searchCachedRadioGarden(cache, "empty")).toEqual([]);
  expect(await searchCachedRadioGarden(cache, "empty")).toEqual([]);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(put.mock.calls[0]?.[2]).toEqual({ expirationTtl: 600 });
});

test("Radio Browser shares validated searches and isolates query and limit", async () => {
  const { cache } = createMetadataCacheFixture();
  const searches: URL[] = [];
  const stationByUuid = new Map([
    [
      UUID_VALID,
      {
        codec: "MP3",
        lastcheckok: 1,
        name: "Public",
        stationuuid: UUID_VALID,
        url_resolved: "https://radio.example/live",
      },
    ],
    [
      UUID_PRIVATE,
      {
        codec: "MP3",
        lastcheckok: 1,
        name: "Private",
        stationuuid: UUID_PRIVATE,
        url_resolved: "https://127.0.0.1/live",
      },
    ],
  ]);

  spyOn(fetchTarget, "fetch").mockImplementation((input) => {
    const url = new URL(String(input));
    if (url.pathname === "/json/servers") {
      return Promise.resolve(
        Response.json([{ name: "de1.api.radio-browser.info" }])
      );
    }
    if (url.hostname === "cloudflare-dns.com") {
      return Promise.resolve(
        Response.json({
          Answer: [{ data: "93.184.216.34", type: 1 }],
          Status: 0,
        })
      );
    }
    if (url.pathname === "/json/stations/byuuid") {
      const uuid = url.searchParams.get("uuids") ?? "";
      const row = stationByUuid.get(uuid);
      return Promise.resolve(Response.json(row ? [row] : []));
    }
    searches.push(url);
    return Promise.resolve(Response.json([...stationByUuid.values()]));
  });

  const first = await searchCachedRadioBrowser(cache, "ambient", 10);
  expect(first.map((station) => station.stationUuid)).toEqual([UUID_VALID]);
  expect(await searchCachedRadioBrowser(cache, "ambient", 10)).toEqual(first);
  expect(searches).toHaveLength(1);
  await searchCachedRadioBrowser(cache, "ambient", 20);
  await searchCachedRadioBrowser(cache, "jazz", 10);
  expect(
    searches.map((url) => [
      url.searchParams.get("name"),
      url.searchParams.get("limit"),
    ])
  ).toEqual([
    ["ambient", "10"],
    ["ambient", "20"],
    ["jazz", "10"],
  ]);
});

test("Radio Browser caches mixed searches and refreshes query-bearing playback on cache hits", async () => {
  const { cache, entries, put } = createMetadataCacheFixture();
  const searches: URL[] = [];
  const lookups: string[] = [];
  let signedToken = 0;

  spyOn(fetchTarget, "fetch").mockImplementation((input) => {
    const url = new URL(String(input));
    if (url.pathname === "/json/servers") {
      return Promise.resolve(
        Response.json([{ name: "de1.api.radio-browser.info" }])
      );
    }
    const buildSigned = () => {
      signedToken += 1;
      return {
        codec: "MP3",
        lastcheckok: 1,
        name: "Signed",
        stationuuid: UUID_SIGNED,
        url_resolved: `https://93.184.216.34/live?token=${signedToken}`,
      };
    };
    const publicRow = {
      codec: "MP3",
      lastcheckok: 1,
      name: "Public",
      stationuuid: UUID_PUBLIC,
      url_resolved: "https://93.184.216.34/public",
    };
    const attributedRow = {
      codec: "MP3",
      lastcheckok: 1,
      name: "Attributed",
      stationuuid: UUID_ATTRIBUTED,
      url_resolved: "https://93.184.216.34/live?utm_source=radio-browser",
    };
    if (url.pathname === "/json/stations/byuuid") {
      const uuid = url.searchParams.get("uuids") ?? "";
      lookups.push(uuid);
      if (uuid === UUID_SIGNED) {
        return Promise.resolve(Response.json([buildSigned()]));
      }
      if (uuid === UUID_PUBLIC) {
        return Promise.resolve(Response.json([publicRow]));
      }
      if (uuid === UUID_ATTRIBUTED) {
        return Promise.resolve(Response.json([attributedRow]));
      }
      return Promise.resolve(Response.json([]));
    }
    searches.push(url);
    return Promise.resolve(
      Response.json([
        {
          codec: "MP3",
          lastcheckok: 1,
          name: "Signed",
          stationuuid: UUID_SIGNED,
          url_resolved: "https://93.184.216.34/live?token=search",
        },
        publicRow,
        attributedRow,
      ])
    );
  });

  const first = await searchCachedRadioBrowser(cache, "mixed", 10);
  expect(first.map((station) => station.stationUuid)).toEqual([
    UUID_SIGNED,
    UUID_PUBLIC,
    UUID_ATTRIBUTED,
  ]);
  expect(first[0]?.urlResolved).toContain("token=1");
  expect(put).toHaveBeenCalledTimes(1);

  lookups.length = 0;
  const second = await searchCachedRadioBrowser(cache, "mixed", 10);
  const third = await searchCachedRadioBrowser(cache, "mixed", 10);
  expect(second.map((station) => station.stationUuid)).toEqual(
    first.map((station) => station.stationUuid)
  );
  expect(second[2]?.urlResolved).toBe(first[2]?.urlResolved);
  expect(second[0]?.urlResolved).toContain("token=2");
  expect(third[0]?.urlResolved).toContain("token=3");
  expect(searches).toHaveLength(1);
  // Public station was served from cache; only query-bearing stations refreshed.
  expect(lookups).not.toContain(UUID_PUBLIC);
  expect(lookups.filter((id) => id === UUID_SIGNED)).toHaveLength(2);
  expect(lookups.filter((id) => id === UUID_ATTRIBUTED)).toHaveLength(2);
  expect(put).toHaveBeenCalledTimes(1);

  const persisted = [...entries.values()].join(",");
  expect(persisted).toContain("Attributed");
  expect(persisted).not.toContain("token=");
  expect(persisted).not.toContain("utm_source=");
});

test("Radio Browser retries a DNS outage instead of caching a partial search", async () => {
  const { cache, put } = createMetadataCacheFixture();
  const dnsResponse = mock(() => new Response(null, { status: 503 }));
  let searches = 0;
  const rows = new Map([
    [
      UUID_DNS,
      {
        name: "Needs DNS",
        stationuuid: UUID_DNS,
        url_resolved: "https://radio.example/live",
      },
    ],
    [
      UUID_PUBLIC_IP,
      {
        name: "Public IP",
        stationuuid: UUID_PUBLIC_IP,
        url_resolved: "https://93.184.216.34/live",
      },
    ],
  ]);

  spyOn(fetchTarget, "fetch").mockImplementation((input) => {
    const url = new URL(String(input));
    if (url.pathname === "/json/servers") {
      return Promise.resolve(
        Response.json([{ name: "de1.api.radio-browser.info" }])
      );
    }
    if (url.hostname === "cloudflare-dns.com") {
      return Promise.resolve(dnsResponse());
    }
    if (url.pathname === "/json/stations/byuuid") {
      const uuid = url.searchParams.get("uuids") ?? "";
      const row = rows.get(uuid);
      return Promise.resolve(Response.json(row ? [row] : []));
    }
    searches += 1;
    return Promise.resolve(Response.json([...rows.values()]));
  });

  await expect(searchCachedRadioBrowser(cache, "dns", 10)).rejects.toThrow();
  expect(put).not.toHaveBeenCalled();

  dnsResponse.mockImplementation(() =>
    Response.json({
      Answer: [{ data: "93.184.216.34", type: 1 }],
      Status: 0,
    })
  );
  const recovered = await searchCachedRadioBrowser(cache, "dns", 10);
  expect(recovered.map((station) => station.stationUuid)).toEqual([
    UUID_DNS,
    UUID_PUBLIC_IP,
  ]);
  expect(await searchCachedRadioBrowser(cache, "dns", 10)).toEqual(recovered);
  expect(searches).toBe(2);
  expect(put).toHaveBeenCalledTimes(1);
});

test("Radio Browser retries failed refreshes and only filters unavailable stations from successful lookups", async () => {
  const { cache, put } = createMetadataCacheFixture();
  let state: "initial" | "outage" | "unsafe" | "missing" | "recovered" =
    "initial";
  let searches = 0;

  spyOn(fetchTarget, "fetch").mockImplementation((input) => {
    const url = new URL(String(input));
    if (url.pathname === "/json/servers") {
      return Promise.resolve(
        Response.json([{ name: "de1.api.radio-browser.info" }])
      );
    }
    const stationRow = {
      name: "Station",
      stationuuid: UUID_STATION,
      url_resolved:
        state === "unsafe"
          ? "https://127.0.0.1/live?token=unsafe"
          : `https://93.184.216.34/live?token=${state}`,
    };
    const publicRow = {
      name: "Public",
      stationuuid: UUID_PUBLIC,
      url_resolved: "https://93.184.216.34/public",
    };
    if (url.pathname === "/json/stations/search") {
      searches += 1;
      return Promise.resolve(Response.json([stationRow, publicRow]));
    }
    if (state === "outage") {
      return Promise.resolve(new Response(null, { status: 503 }));
    }
    if (state === "missing") {
      return Promise.resolve(Response.json([]));
    }
    const uuid = url.searchParams.get("uuids") ?? "";
    if (uuid === UUID_STATION) {
      return Promise.resolve(Response.json([stationRow]));
    }
    if (uuid === UUID_PUBLIC) {
      return Promise.resolve(Response.json([publicRow]));
    }
    return Promise.resolve(Response.json([]));
  });

  const first = await searchCachedRadioBrowser(cache, "refresh", 10);
  expect(first).toHaveLength(2);
  state = "outage";
  await expect(
    searchCachedRadioBrowser(cache, "refresh", 10)
  ).rejects.toThrow();
  state = "unsafe";
  expect(
    (await searchCachedRadioBrowser(cache, "refresh", 10)).map(
      (station) => station.stationUuid
    )
  ).toEqual([UUID_PUBLIC]);
  state = "missing";
  expect(
    (await searchCachedRadioBrowser(cache, "refresh", 10)).map(
      (station) => station.stationUuid
    )
  ).toEqual([UUID_PUBLIC]);
  state = "recovered";
  const recovered = await searchCachedRadioBrowser(cache, "refresh", 10);
  expect(recovered.map((station) => station.stationUuid)).toEqual([
    UUID_STATION,
    UUID_PUBLIC,
  ]);
  expect(recovered[0]?.urlResolved).toContain("token=recovered");
  expect(searches).toBe(1);
  expect(put).toHaveBeenCalledTimes(1);
});

test("Radio Browser caches valid empty searches and bypasses the old failure-prone key", async () => {
  const { cache, put } = createMetadataCacheFixture();
  await cacheMetadata({
    cache,
    key: ["radio-browser", "search", "empty", 10],
    retrieve: async () => [{ stationUuid: "old-partial-result" }],
    ttl: DIRECTORY_SEARCH_TTL,
  });
  let searches = 0;
  spyOn(fetchTarget, "fetch").mockImplementation((input) => {
    if (String(input).includes("/json/servers")) {
      return Promise.resolve(
        Response.json([{ name: "de1.api.radio-browser.info" }])
      );
    }
    searches += 1;
    return Promise.resolve(Response.json([]));
  });
  expect(await searchCachedRadioBrowser(cache, "empty", 10)).toEqual([]);
  expect(await searchCachedRadioBrowser(cache, "empty", 10)).toEqual([]);
  expect(searches).toBe(1);
  expect(put).toHaveBeenCalledTimes(2);
});
