import { afterEach, expect, jest, mock, spyOn, test } from "bun:test";

import { testStore, urlOf } from "@/lib/metadata/test-network";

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
  jest.useRealTimers();
  globalThis.fetch = originalFetch;
});

const UUID_VALID = "11111111-1111-4111-8111-111111111111";
const UUID_PRIVATE = "22222222-2222-4222-8222-222222222222";
const UUID_SIGNED = "33333333-3333-4333-8333-333333333333";
const UUID_PUBLIC = "44444444-4444-4444-8444-444444444444";
const UUID_DNS = "66666666-6666-4666-8666-666666666666";
const UUID_PUBLIC_IP = "77777777-7777-4777-8777-777777777777";

test("Radio Garden shares station attributes but resolves playback on every request", async () => {
  const { entries, store, ttls } = testStore();
  let attributes = 0;
  let streams = 0;
  spyOn(fetchTarget, "fetch").mockImplementation((input) => {
    if (urlOf(input).includes("/listen/")) {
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
  expect(await getCachedRadioGardenItem(store, "station")).toEqual({
    metadata: {
      channelId: "station",
      countryTitle: "Italy",
      itemType: "channel",
      name: "Station",
      placeTitle: "Rome",
      platform: "radiogarden",
      subtitle: "Rome, Italy",
      url: "https://radio.garden/listen/station/station",
    },
    streamUrl: "https://audio.example/live?token=1",
  });
  expect(await getCachedRadioGardenItem(store, "station")).toMatchObject({
    streamUrl: "https://audio.example/live?token=2",
  });
  expect(attributes).toBe(1);
  expect(streams).toBe(2);
  expect(ttls).toEqual([86_400_000]);
  expect([...entries.values()].join(",")).not.toContain("token=");
});

test("Radio Garden caches empty searches but retries upstream failures", async () => {
  const { store, ttls } = testStore();
  const fetchMock = spyOn(fetchTarget, "fetch").mockResolvedValue(
    new Response(null, { status: 503 })
  );
  await expect(searchCachedRadioGarden(store, "empty")).rejects.toThrow();
  expect(ttls).toEqual([]);
  fetchMock.mockImplementation(() =>
    Promise.resolve(Response.json({ hits: { hits: [] } }))
  );
  expect(await searchCachedRadioGarden(store, "empty")).toEqual([]);
  expect(await searchCachedRadioGarden(store, "empty")).toEqual([]);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(ttls).toEqual([600_000]);
});

test("Radio Browser shares validated searches and isolates query and limit", async () => {
  const { store } = testStore();
  const searches: URL[] = [];
  const rows = [
    {
      codec: "MP3",
      lastcheckok: 1,
      name: "Public",
      stationuuid: UUID_VALID,
      url_resolved: "https://radio.example/live",
    },
    {
      codec: "MP3",
      lastcheckok: 1,
      name: "Private",
      stationuuid: UUID_PRIVATE,
      url_resolved: "https://127.0.0.1/live",
    },
  ];

  spyOn(fetchTarget, "fetch").mockImplementation((input) => {
    const url = new URL(urlOf(input));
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
    searches.push(url);
    return Promise.resolve(Response.json(rows));
  });

  const first = await searchCachedRadioBrowser(store, "ambient", 10);
  expect(first.map((station) => station.stationUuid)).toEqual([UUID_VALID]);
  expect(await searchCachedRadioBrowser(store, "ambient", 10)).toEqual(first);
  expect(searches).toHaveLength(1);
  await searchCachedRadioBrowser(store, "ambient", 20);
  await searchCachedRadioBrowser(store, "jazz", 10);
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

test("Radio Browser lists what one search found, and asks nothing more on a cache hit", async () => {
  const { store, ttls } = testStore();
  const requests: string[] = [];
  const rows = [
    {
      bitrate: 192,
      codec: "AAC+",
      country: "Taiwan, Republic Of China",
      favicon: "https://radio.example/logo.png",
      hls: 1,
      homepage: "https://radio.example/",
      lastcheckok: 1,
      lastchecktime: "2026-12-23 19:44:48",
      name: "Signed",
      state: "Taipei",
      stationuuid: UUID_SIGNED,
      tags: "news,talk",
      url: "https://93.184.216.34/list.pls",
      url_resolved: "https://93.184.216.34/live.m3u8?token=signed",
    },
    {
      bitrate: 128,
      codec: "MP3",
      country: "",
      homepage: "http://127.0.0.1/admin",
      lastcheckok: 1,
      name: "No place",
      stationuuid: UUID_PUBLIC,
      url_resolved: "https://93.184.216.34/live",
    },
  ];
  spyOn(fetchTarget, "fetch").mockImplementation((input) => {
    const { pathname } = new URL(urlOf(input));
    if (pathname === "/json/servers") {
      return Promise.resolve(
        Response.json([{ name: "de1.api.radio-browser.info" }])
      );
    }
    requests.push(pathname);
    return Promise.resolve(Response.json(rows));
  });

  const found = await searchCachedRadioBrowser(store, "facts", 10);
  expect(found).toEqual([
    {
      bitrate: 192,
      codec: "AAC+",
      country: "Taiwan, Republic Of China",
      favicon: "https://radio.example/logo.png",
      hls: true,
      homepage: "https://radio.example/",
      lastCheckOk: true,
      lastCheckTime: "2026-12-23 19:44:48",
      name: "Signed",
      state: "Taipei",
      stationUuid: UUID_SIGNED,
      tags: ["news", "talk"],
      url: "https://93.184.216.34/live.m3u8?token=signed",
      urlResolved: "https://93.184.216.34/live.m3u8?token=signed",
    },
    {
      bitrate: 128,
      codec: "MP3",
      country: "",
      favicon: "",
      hls: false,
      homepage: "",
      lastCheckOk: true,
      lastCheckTime: "",
      name: "No place",
      state: "",
      stationUuid: UUID_PUBLIC,
      tags: [],
      url: "https://93.184.216.34/live",
      urlResolved: "https://93.184.216.34/live",
    },
  ]);
  expect(await searchCachedRadioBrowser(store, "facts", 10)).toEqual(found);
  expect(requests).toEqual(["/json/stations/search"]);
  expect(ttls).toHaveLength(1);
});

test("Radio Browser retries a DNS outage instead of caching a partial search", async () => {
  const { store, ttls } = testStore();
  const dnsResponse = mock(() => new Response(null, { status: 503 }));
  let searches = 0;
  const rows = [
    {
      name: "Needs DNS",
      stationuuid: UUID_DNS,
      url_resolved: "https://radio.example/live",
    },
    {
      name: "Public IP",
      stationuuid: UUID_PUBLIC_IP,
      url_resolved: "https://93.184.216.34/live",
    },
  ];

  spyOn(fetchTarget, "fetch").mockImplementation((input) => {
    const url = new URL(urlOf(input));
    if (url.pathname === "/json/servers") {
      return Promise.resolve(
        Response.json([{ name: "de1.api.radio-browser.info" }])
      );
    }
    if (url.hostname === "cloudflare-dns.com") {
      return Promise.resolve(dnsResponse());
    }
    searches += 1;
    return Promise.resolve(Response.json(rows));
  });

  await expect(searchCachedRadioBrowser(store, "dns", 10)).rejects.toThrow(
    "Radio Browser DNS lookup failed"
  );
  expect(ttls).toEqual([]);

  dnsResponse.mockImplementation(() =>
    Response.json({
      Answer: [{ data: "93.184.216.34", type: 1 }],
      Status: 0,
    })
  );
  const recovered = await searchCachedRadioBrowser(store, "dns", 10);
  expect(recovered.map((station) => station.stationUuid)).toEqual([
    UUID_DNS,
    UUID_PUBLIC_IP,
  ]);
  expect(await searchCachedRadioBrowser(store, "dns", 10)).toEqual(recovered);
  expect(searches).toBe(2);
  expect(ttls).toHaveLength(1);
});

test("Radio Browser checks three addresses at a time and each hostname once, in the directory's order", async () => {
  const { store } = testStore();
  const hosts = ["a", "inside", "a", "b", "inside", "c", "d"];
  spyOn(fetchTarget, "fetch").mockImplementation((input) =>
    Promise.resolve(
      Response.json(
        urlOf(input).includes("/json/servers")
          ? [{ name: "de1.api.radio-browser.info" }]
          : hosts.map((host, index) => ({
              name: `${host} ${index}`,
              stationuuid: `${UUID_VALID.slice(0, -1)}${index}`,
              url_resolved: `https://${host}.example/${index}`,
            }))
      )
    )
  );
  const asked: string[] = [];
  let open = 0;
  let mostOpen = 0;
  jest.useFakeTimers();
  const searching = searchCachedRadioBrowser(
    store,
    "side by side",
    10,
    async (hostname) => {
      asked.push(hostname);
      open += 1;
      mostOpen = Math.max(mostOpen, open);
      // The first host answers last.
      await jest.advanceTimersByTimeAsync(hostname === "a.example" ? 30 : 5);
      open -= 1;
      return [hostname === "inside.example" ? "10.0.0.1" : "93.184.216.34"];
    }
  );
  await jest.advanceTimersByTimeAsync(35);
  const found = await searching;

  expect(found.map(({ name }) => name)).toEqual([
    "a 0",
    "a 2",
    "b 3",
    "c 5",
    "d 6",
  ]);
  expect(asked.toSorted()).toEqual(
    ["a", "b", "c", "d", "inside"].map((host) => `${host}.example`)
  );
  expect(mostOpen).toBeGreaterThan(1);
  expect(mostOpen).toBeLessThanOrEqual(3);
});

test("Radio Browser caches valid empty searches", async () => {
  const { store, ttls } = testStore();
  let searches = 0;
  spyOn(fetchTarget, "fetch").mockImplementation((input) => {
    if (urlOf(input).includes("/json/servers")) {
      return Promise.resolve(
        Response.json([{ name: "de1.api.radio-browser.info" }])
      );
    }
    searches += 1;
    return Promise.resolve(Response.json([]));
  });
  expect(await searchCachedRadioBrowser(store, "empty", 10)).toEqual([]);
  expect(await searchCachedRadioBrowser(store, "empty", 10)).toEqual([]);
  expect(searches).toBe(1);
  expect(ttls).toHaveLength(1);
});

test("Radio Garden's search keeps a place with a comma whole", async () => {
  const { store } = testStore();
  spyOn(fetchTarget, "fetch").mockImplementation(() =>
    Promise.resolve(
      Response.json({
        hits: {
          hits: [
            {
              _source: {
                page: {
                  country: { title: "United States" },
                  place: { title: "Washington, D.C." },
                  title: "Example FM",
                  url: "/listen/example-fm/abc12345",
                  website: "https://fm.example/",
                },
                type: "channel",
              },
            },
          ],
        },
      })
    )
  );
  const expected = [
    {
      channelId: "abc12345",
      countryTitle: "United States",
      placeTitle: "Washington, D.C.",
      subtitle: "Washington, D.C., United States",
      title: "Example FM",
      url: "https://radio.garden/listen/example-fm/abc12345",
      website: "https://fm.example/",
    },
  ];
  expect(await searchCachedRadioGarden(store, "comma")).toEqual(expected);
  expect(await searchCachedRadioGarden(store, "comma")).toEqual(expected);
});
