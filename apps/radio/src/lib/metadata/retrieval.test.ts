import { describe, expect, test } from "bun:test";

import { makeMetadataRuntime, metadataRuntime } from "@/lib/worker-runtime";

import { createRadioMetadataRetrieval } from "./retrieval";
import { createMetadataUpstreamFetch } from "./upstream-fetch";

function jsonResponse(data: unknown): Response {
  return Response.json(data);
}

function icyResponse(
  rawTitle: string,
  metaInt = 4,
  headers: Record<string, string> = { "icy-name": "Gatto Misterioso" }
): Response {
  const metadata = new TextEncoder().encode(`StreamTitle='${rawTitle}';`);
  const blockLength = Math.ceil(metadata.byteLength / 16) * 16;
  const body = new Uint8Array(metaInt + 1 + blockLength);
  body.fill(0xff, 0, metaInt);
  body[metaInt] = blockLength / 16;
  body.set(metadata, metaInt + 1);
  return new Response(body, {
    headers: { ...headers, "icy-metaint": String(metaInt) },
  });
}

describe("radio metadata retrieval", () => {
  test("blocks a custom status URL that redirects to a private address", async () => {
    const calls: string[] = [];
    const retrieval = createRadioMetadataRetrieval({
      captureError: () => undefined,
      runtime: makeMetadataRuntime((url) => {
        calls.push(String(url));
        return Promise.resolve(
          new Response(null, {
            headers: { location: "http://127.0.0.1/status-json.xsl" },
            status: 302,
          })
        );
      }),
      now: () => 1000,
    });

    const response = await retrieval.retrieve("https://radio.example/live", {
      kind: "icecast-status",
      url: "https://status.example/status-json.xsl",
    });

    expect(calls).toEqual(["https://status.example/status-json.xsl"]);
    expect(response).toMatchObject({
      error: { code: "RADIO_METADATA_INTERNAL_ADDRESS" },
      ok: false,
    });
  });

  test("fails closed on private redirects for custom Airtime, AzuraCast, and SHOUTcast endpoints without falling back to ICY", async () => {
    const cases = [
      {
        config: {
          kind: "airtime-live-info" as const,
          urls: [
            "https://status.example/live-info-1",
            "https://status.example/live-info-2",
          ],
        },
        firstUrl: "https://status.example/live-info-1",
      },
      {
        config: {
          kind: "azuracast-now-playing" as const,
          url: "https://status.example/api/nowplaying/main",
        },
        firstUrl: "https://status.example/api/nowplaying/main",
      },
      {
        config: {
          kind: "shoutcast-status" as const,
          url: "https://status.example/stats?sid=1&json=1",
        },
        firstUrl: "https://status.example/stats?sid=1&json=1",
      },
    ];

    for (const entry of cases) {
      const calls: string[] = [];
      const streamUrl = "https://radio.example/live.mp3";
      const retrieval = createRadioMetadataRetrieval({
        captureError: () => undefined,
        runtime: makeMetadataRuntime((url) => {
          calls.push(String(url));
          if (String(url) === streamUrl) {
            return Promise.resolve(icyResponse("Should Not - Fallback"));
          }
          return Promise.resolve(
            new Response(null, {
              headers: { location: "http://127.0.0.1/private" },
              status: 302,
            })
          );
        }),
        now: () => 1000,
      });

      // biome-ignore lint/performance/noAwaitInLoops: Check each protocol sequentially for isolated call tracking.
      const response = await retrieval.retrieve(streamUrl, entry.config);
      expect(calls).toEqual([entry.firstUrl]);
      expect(response).toMatchObject({
        error: { code: "RADIO_METADATA_INTERNAL_ADDRESS" },
        ok: false,
      });
    }
  });

  test("fails closed with RADIO_METADATA_HOSTNAME_RESOLUTION_FAILED when DNS resolution fails", async () => {
    const calls: string[] = [];
    const streamUrl = "https://radio.example/live.mp3";
    const retrieval = createRadioMetadataRetrieval({
      captureError: () => undefined,
      runtime: makeMetadataRuntime(
        (url) => {
          calls.push(String(url));
          return Promise.resolve(icyResponse("Should Not - Fallback"));
        },
        () => Promise.resolve([])
      ),
      now: () => 1000,
    });

    const response = await retrieval.retrieve(streamUrl, {
      kind: "airtime-live-info",
      urls: ["https://unresolved.example/live-info"],
    });

    expect(calls).toEqual([]);
    expect(response).toMatchObject({
      error: { code: "RADIO_METADATA_HOSTNAME_RESOLUTION_FAILED" },
      ok: false,
    });
  });

  test("validates each redirect target hostname once per hop", async () => {
    const resolvedHosts: string[] = [];
    const upstream = createMetadataUpstreamFetch(
      (url) => {
        if (url === "https://start.example/live") {
          return Promise.resolve(
            new Response(null, {
              headers: { location: "https://dest.example/final" },
              status: 302,
            })
          );
        }
        return Promise.resolve(new Response("ok", { status: 200 }));
      },
      (hostname) => {
        resolvedHosts.push(hostname);
        return Promise.resolve(["93.184.216.34"]);
      }
    );

    const response = await upstream("https://start.example/live");
    expect(response.status).toBe(200);
    expect(resolvedHosts).toEqual(["start.example", "dest.example"]);
  });

  test("shares one metadata runtime cache across curated NTS channels", async () => {
    const calls: string[] = [];
    const now = Date.parse("2026-10-23T12:30:00Z");
    const retrieval = createRadioMetadataRetrieval({
      runtime: makeMetadataRuntime((url) => {
        calls.push(String(url));
        return Promise.resolve(
          jsonResponse({
            results: ["1", "2"].map((channel_name) => ({
              channel_name,
              now: {
                broadcast_title: `NTS ${channel_name}`,
                end_timestamp: "2026-10-23T13:00:00Z",
                start_timestamp: "2026-10-23T12:00:00Z",
              },
            })),
          })
        );
      }),
      now: () => now,
    });

    const first = await retrieval.retrieve(
      "https://streams.radiomast.io/nts1",
      {
        channel: "1",
        kind: "nts-live-api",
      }
    );
    const second = await retrieval.retrieve(
      "https://streams.radiomast.io/nts2",
      {
        channel: "2",
        kind: "nts-live-api",
      }
    );

    expect(first).toMatchObject({ data: { title: "NTS 1" }, ok: true });
    expect(second).toMatchObject({ data: { title: "NTS 2" }, ok: true });
    expect(calls).toEqual(["https://www.nts.live/api/v2/live"]);
  });

  test("uses configured Icecast status without opening the live audio stream", async () => {
    const calls: string[] = [];
    const retrieval = createRadioMetadataRetrieval({
      runtime: makeMetadataRuntime((url) => {
        calls.push(String(url));
        if (String(url).endsWith("/status-json.xsl")) {
          return Promise.resolve(
            jsonResponse({
              icestats: {
                source: {
                  listenurl: "https://radio.example/live",
                  title: "Artist - Title",
                },
              },
            })
          );
        }
        throw new Error("live stream should not be opened");
      }),
      now: () => 1000,
    });

    const response = await retrieval.retrieve("https://radio.example/live", {
      kind: "icecast-status",
    });

    expect(response).toMatchObject({
      data: {
        artist: "Artist",
        metadataSource: "icecast-status-json",
        title: "Title",
      },
      ok: true,
    });
    expect(calls).toEqual(["https://radio.example/status-json.xsl"]);
  });

  test("uses configured Airtime endpoint without probing alternatives", async () => {
    const calls: string[] = [];
    const retrieval = createRadioMetadataRetrieval({
      runtime: makeMetadataRuntime((url) => {
        calls.push(String(url));
        return Promise.resolve(
          jsonResponse({
            tracks: {
              current: {
                metadata: {
                  artist_name: "Artist",
                  track_title: "Title",
                },
              },
            },
          })
        );
      }),
      now: () => 1000,
    });

    const response = await retrieval.retrieve("https://radio.example/live", {
      kind: "airtime-live-info",
      urls: ["https://metadata.example/live-info"],
    });

    expect(response).toMatchObject({
      data: {
        artist: "Artist",
        metadataSource: "airtime-live-info",
        title: "Title",
      },
      ok: true,
    });
    expect(calls).toEqual(["https://metadata.example/live-info"]);
  });

  test("routes curated Airtime stations through brand enrichment", async () => {
    const calls: string[] = [];
    const retrieval = createRadioMetadataRetrieval({
      runtime: makeMetadataRuntime((url) => {
        const href = String(url);
        calls.push(href);
        if (href === "https://radio.syg.ma/stats-icecast.json") {
          return Promise.resolve(
            jsonResponse({
              tracks: {
                current: {
                  metadata: {
                    info_url: "sygma-ep-1",
                    track_title: "Show Title",
                  },
                  name: "Show Title",
                },
              },
            })
          );
        }
        if (href === "https://backend.radio.syg.ma/episodes/sygma-ep-1.json") {
          return Promise.resolve(
            jsonResponse({
              description: "Curated description",
              picture: { url: "https://radio-cdn.syg.ma/ep1.jpg" },
              slug: "sygma-ep-1",
              title: "Show Title",
            })
          );
        }
        return Promise.resolve(new Response(null, { status: 404 }));
      }),
      now: () => 1000,
    });

    const response = await retrieval.retrieve(
      "https://radio.syg.ma/audio.mp3",
      {
        kind: "airtime-live-info",
        urls: ["https://radio.syg.ma/stats-icecast.json"],
      }
    );

    expect(response).toMatchObject({
      data: {
        artworkUrl: "https://radio-cdn.syg.ma/ep1.jpg",
        channelId: "avoid-radio-sygma-radio",
        itemUrl: "https://radio.syg.ma/episodes/sygma-ep-1",
        metadataSource: "airtime-live-info",
        rawTitle: "Show Title",
        source: "airtime-live-info",
        stationDescription: "Curated description",
        stationName: "Sygma Radio",
        streamUrl: "https://radio.syg.ma/audio.mp3",
        title: "Show Title",
      },
      ok: true,
    });
    expect(response.ok && "stationName" in response.data).toBe(true);
    expect(calls).toContain(
      "https://backend.radio.syg.ma/episodes/sygma-ep-1.json"
    );

    // An Airtime config without its own URLs still routes curated stations through their brand.
    const emptyConfigResponse = await retrieval.retrieve(
      "https://radio.syg.ma/audio.mp3",
      { kind: "airtime-live-info", urls: [] }
    );
    expect(emptyConfigResponse).toMatchObject({
      data: {
        artworkUrl: "https://radio-cdn.syg.ma/ep1.jpg",
        channelId: "avoid-radio-sygma-radio",
        itemUrl: "https://radio.syg.ma/episodes/sygma-ep-1",
        stationDescription: "Curated description",
      },
      ok: true,
    });
  });

  test("uses custom Airtime endpoints on a curated stream", async () => {
    const calls: string[] = [];
    const retrieval = createRadioMetadataRetrieval({
      runtime: makeMetadataRuntime((url) => {
        calls.push(String(url));
        return Promise.resolve(
          jsonResponse({
            tracks: {
              current: {
                metadata: {
                  artist_name: "Custom Artist",
                  track_title: "Custom Title",
                },
              },
            },
          })
        );
      }),
      now: () => 1000,
    });

    const response = await retrieval.retrieve(
      "https://radio.syg.ma/audio.mp3",
      {
        kind: "airtime-live-info",
        urls: ["https://metadata.example/live-info"],
      }
    );

    expect(response).toMatchObject({
      data: {
        artist: "Custom Artist",
        metadataSource: "airtime-live-info",
        title: "Custom Title",
      },
      ok: true,
    });
    expect(calls).toEqual(["https://metadata.example/live-info"]);
  });

  test("enriches Cashmere and HKCR curated stations end-to-end with artwork, links, genres, and descriptions", async () => {
    const showId = "65f1a2b3c4d5e6f7a8b9c0d1";
    const sampledAt = Date.UTC(2026, 8, 29, 21, 30, 0);
    const retrieval = createRadioMetadataRetrieval({
      runtime: makeMetadataRuntime((url) => {
        const href = String(url);
        if (href === "https://cashmereradio.airtime.pro/api/live-info-v2") {
          return Promise.resolve(
            jsonResponse({
              shows: {
                current: {
                  name: "Estades",
                  url: "https://cashmereradio.com/shows/estades/",
                },
              },
              station: { timezone: "Europe/Berlin" },
              tracks: {
                current: {
                  metadata: {
                    artist_name: "Estades",
                    track_title: "Equilibrio Hecho del Cuerpo",
                  },
                },
              },
            })
          );
        }
        if (
          href.startsWith(
            "https://backstage.cashmereradio.com/wp-json/wp/v2/pages?"
          )
        ) {
          return Promise.resolve(
            jsonResponse([
              {
                _embedded: {
                  "wp:featuredmedia": [
                    {
                      source_url:
                        "https://media.cashmereradio.com/wp-content/uploads/Estades.jpg",
                    },
                  ],
                },
                content: { rendered: "<p>Madrid collective broadcast.</p>" },
                link: "https://backstage.cashmereradio.com/shows/estades/",
                slug: "estades",
                title: { rendered: "Estades" },
              },
            ])
          );
        }
        if (href.startsWith("https://cms.hkcr.live/schedule/range?")) {
          return Promise.resolve(
            jsonResponse([
              {
                date: "2026-09-30",
                endTime: "06:00",
                show: showId,
                startTime: "05:00",
                title: "417hz w/ Ana Roman",
              },
            ])
          );
        }
        if (href.startsWith("https://cms.hkcr.live/replay-slots/range?")) {
          return Promise.resolve(jsonResponse({ slots: [] }));
        }
        if (href === `https://cms.hkcr.live/shows/${showId}`) {
          return Promise.resolve(
            jsonResponse({
              _id: showId,
              content: "<p>Healing frequencies &amp; modular experiments.</p>",
              picture: { url: "https://cdn.hkcr.live/originals/ana.jpg" },
              resident: { name: "Ana Roman", slug: "ana-roman" },
              slug: "417hz-w-ana-roman-24-03-2023",
              tags: [
                { name: "417hz" },
                { name: "Ana Roman" },
                { name: "Techno" },
                { name: "Experimental" },
              ],
              title: "417hz w/ Ana Roman",
            })
          );
        }
        return Promise.resolve(new Response(null, { status: 404 }));
      }),
      now: () => sampledAt,
    });

    const cashmere = await retrieval.retrieve(
      "https://cashmereradio.out.airtime.pro/cashmereradio_b",
      {
        kind: "airtime-live-info",
        urls: ["https://cashmereradio.airtime.pro/api/live-info-v2"],
      }
    );
    expect(cashmere).toMatchObject({
      data: {
        artist: "Estades",
        artworkUrl:
          "https://media.cashmereradio.com/wp-content/uploads/Estades.jpg",
        channelId: "avoid-radio-cashmere-radio",
        description: "Madrid collective broadcast.",
        images: [
          {
            url: "https://media.cashmereradio.com/wp-content/uploads/Estades.jpg",
          },
        ],
        itemUrl: "https://cashmereradio.com/shows/estades/",
        stationDescription: "Madrid collective broadcast.",
        title: "Equilibrio Hecho del Cuerpo",
      },
      ok: true,
    });

    const hkcr = await retrieval.retrieve(
      "https://stream-test.hkcr.live/hls/main.m3u8",
      { kind: "hkcr-schedule" }
    );
    expect(hkcr).toMatchObject({
      data: {
        artist: "Ana Roman",
        artworkUrl: "https://cdn.hkcr.live/originals/ana.jpg",
        channelId: "avoid-radio-hkcr",
        description: "Healing frequencies & modular experiments.",
        genre: "Techno, Experimental",
        images: [{ url: "https://cdn.hkcr.live/originals/ana.jpg" }],
        itemUrl: "https://hkcr.live/shows/417hz-w-ana-roman-24-03-2023",
        stationDescription: "Healing frequencies & modular experiments.",
        title: "417hz w/ Ana Roman",
      },
      ok: true,
    });
  });

  test("uses configured AzuraCast endpoint without probing alternatives", async () => {
    const calls: string[] = [];
    const retrieval = createRadioMetadataRetrieval({
      runtime: makeMetadataRuntime((url) => {
        calls.push(String(url));
        return Promise.resolve(
          jsonResponse({
            now_playing: { song: { artist: "Artist", title: "Title" } },
          })
        );
      }),
      now: () => 1000,
    });

    const response = await retrieval.retrieve("https://radio.example/live", {
      kind: "azuracast-now-playing",
      url: "https://metadata.example/api/nowplaying/main",
    });

    expect(response).toMatchObject({
      data: {
        artist: "Artist",
        metadataSource: "azuracast-now-playing",
        title: "Title",
      },
      ok: true,
    });
    expect(calls).toEqual(["https://metadata.example/api/nowplaying/main"]);
  });

  test("falls back to ICY metadata when an external metadata API is unavailable", async () => {
    const calls: string[] = [];
    const streamUrl =
      "https://azuracast.gattomisterioso.top/listen/gatto_misterioso/radio.mp3";
    const retrieval = createRadioMetadataRetrieval({
      runtime: makeMetadataRuntime((url) => {
        calls.push(String(url));
        if (String(url) === streamUrl) {
          return Promise.resolve(icyResponse("Artist - Fallback Title"));
        }
        return Promise.resolve(
          new Response("<html>Resource Access - Pangolin</html>", {
            headers: { "content-type": "text/html" },
          })
        );
      }),
      now: () => 1000,
    });

    const response = await retrieval.retrieve(streamUrl, {
      kind: "azuracast-now-playing",
    });

    expect(response).toMatchObject({
      data: {
        artist: "Artist",
        channelName: "Gatto Misterioso",
        metadataSource: "icy",
        title: "Fallback Title",
      },
      ok: true,
    });
    expect(calls).toEqual([
      "https://azuracast.gattomisterioso.top/api/nowplaying/gatto_misterioso",
      "https://azuracast.gattomisterioso.top/api/nowplaying",
      streamUrl,
    ]);
  });

  test("refreshes the upstream sample when a show ends before the HTTP TTL", async () => {
    const end = Date.UTC(2026, 8, 29, 22);
    let now = end - 5000;
    let calls = 0;
    const retrieval = createRadioMetadataRetrieval({
      runtime: makeMetadataRuntime(() => {
        calls += 1;
        return Promise.resolve(
          jsonResponse({
            now: {
              name: now < end ? "Acoustic Ecology" : "Night Music",
              starts_ends:
                now < end
                  ? "Tuesday 29th September 2026 22:30 - 23:00 BST"
                  : "Tuesday 29th September 2026 23:00 - 23:30 BST",
            },
          })
        );
      }),
      now: () => now,
    });
    const read = () =>
      retrieval.retrieve("https://stream.resonance.fm/resonance-extra", {
        kind: "resonance-extra-api",
      });
    expect(await read()).toMatchObject({
      ok: true,
      data: { title: "Acoustic Ecology" },
    });
    now = end - 1000;
    expect(await read()).toMatchObject({
      ok: true,
      data: { title: "Acoustic Ecology" },
    });
    expect(calls).toBe(1);
    now = end + 5000;
    expect(await read()).toMatchObject({
      ok: true,
      data: { title: "Night Music" },
    });
    now = end + 10_000;
    expect(await read()).toMatchObject({
      ok: true,
      data: { title: "Night Music" },
    });
    expect(calls).toBe(2);
  });

  test("falls back to Resonance Extra ICY metadata when its schedule API is unavailable", async () => {
    const calls: string[] = [];
    const streamUrl = "https://stream.resonance.fm/resonance-extra";
    const retrieval = createRadioMetadataRetrieval({
      runtime: makeMetadataRuntime((url) => {
        calls.push(String(url));
        return Promise.resolve(
          String(url) === streamUrl
            ? icyResponse("Fallback Artist - Fallback Title")
            : new Response(null, { status: 503 })
        );
      }),
      now: () => 1000,
    });

    const response = await retrieval.retrieve(streamUrl, {
      kind: "resonance-extra-api",
    });

    expect(response).toMatchObject({
      data: {
        artist: "Fallback Artist",
        metadataSource: "icy",
        title: "Fallback Title",
      },
      ok: true,
    });
    expect(calls).toEqual([
      "https://x.resonance.fm/api/current_and_upcoming",
      streamUrl,
    ]);
  });

  test("preserves LYL on-air metadata when calendar entries are ambiguous", async () => {
    const calls: string[] = [];
    const streamUrl = "https://icecast.lyl.live/live";
    const retrieval = createRadioMetadataRetrieval({
      runtime: makeMetadataRuntime((url) => {
        calls.push(String(url));
        if (String(url) === streamUrl) {
          return Promise.resolve(icyResponse("LYL Radio - Live"));
        }
        return Promise.resolve(
          jsonResponse({
            data: {
              calendar: [
                {
                  end: "2026-09-03T17:30:00.000Z",
                  slug: "episode-a",
                  start: "2026-09-03T16:30:00.000Z",
                  title: "Episode A",
                  type: "EPISODE",
                },
                {
                  end: "2026-09-03T17:30:00.000Z",
                  slug: "episode-b",
                  start: "2026-09-03T16:30:00.000Z",
                  title: "Episode B",
                  type: "EPISODE",
                },
              ],
              onair: {
                hls: "https://radio.lyl.live/hls/live.m3u8",
                title: "LYL Radio - Live",
              },
            },
          })
        );
      }),
      now: () => Date.parse("2026-09-03T16:45:00.000Z"),
    });

    const response = await retrieval.retrieve(streamUrl, { kind: "lyl-api" });

    expect(response).toMatchObject({
      data: {
        artist: "LYL Radio",
        metadataSource: "lyl-api",
        title: "Live",
      },
      ok: true,
    });
    expect(calls).toEqual(["https://strapi.lyl.live/graphql"]);
  });

  test.each(["EPISODE", "SHOW"])(
    "preserves LYL calendar metadata when %s details time out",
    async (type) => {
      let calls = 0;
      let detailSignal: AbortSignal | null | undefined;
      const retrieval = createRadioMetadataRetrieval({
        runtime: makeMetadataRuntime((_url, init) => {
          calls += 1;
          if (calls === 1) {
            return Promise.resolve(
              jsonResponse({
                data: {
                  calendar: [
                    {
                      artists: "Current Host",
                      end: "2026-09-03T17:30:00.000Z",
                      slug: "current-entry",
                      start: "2026-09-03T16:30:00.000Z",
                      title: "Current Entry",
                      type,
                    },
                  ],
                  onair: {
                    hls: "https://radio.lyl.live/hls/live.m3u8",
                    title: "Current Host - Current Entry",
                  },
                },
              })
            );
          }
          detailSignal = init?.signal;
          return new Promise((_resolve, reject) => {
            detailSignal?.addEventListener(
              "abort",
              () => reject(detailSignal?.reason),
              { once: true }
            );
          });
        }),
        now: () => Date.parse("2026-09-03T16:45:00.000Z"),
        timeoutMs: 20,
      });

      const response = await retrieval.retrieve(
        "https://icecast.lyl.live/live",
        { kind: "lyl-api" }
      );

      expect(response).toMatchObject({
        data: {
          artist: "Current Host",
          itemUrl: `https://lyl.live/${type === "EPISODE" ? "episode" : "show"}/current-entry`,
          metadataSource: "lyl-api",
          title: "Current Entry",
        },
        ok: true,
      });
      expect(calls).toBe(2);
      expect(detailSignal?.aborted).toBeTrue();
    }
  );

  test("falls back to Radio Alhara ICY metadata when its API is unavailable", async () => {
    const calls: string[] = [];
    const streamUrl = "https://n03.radiojar.com/78cxy6wkxtzuv";
    const retrieval = createRadioMetadataRetrieval({
      runtime: makeMetadataRuntime((url) => {
        calls.push(String(url));
        return Promise.resolve(
          String(url) === streamUrl
            ? icyResponse("Radio Alhara - Dimkal")
            : new Response(null, { status: 503 })
        );
      }),
      now: () => 1000,
    });

    const response = await retrieval.retrieve(streamUrl, {
      kind: "radio-alhara-api",
    });

    expect(response).toMatchObject({
      data: {
        artist: "Radio Alhara",
        metadataSource: "icy",
        title: "Dimkal",
      },
      ok: true,
    });
    expect(calls).toEqual([
      "https://ch2.radioalhara.net/api/now-playing",
      streamUrl,
    ]);
  });

  test("uses configured SHOUTcast status endpoint without probing alternatives", async () => {
    const calls: string[] = [];
    const retrieval = createRadioMetadataRetrieval({
      runtime: makeMetadataRuntime((url) => {
        calls.push(String(url));
        return Promise.resolve(
          jsonResponse({
            songtitle: "Artist - Title",
          })
        );
      }),
      now: () => 1000,
    });

    const response = await retrieval.retrieve("https://radio.example/live", {
      kind: "shoutcast-status",
      sid: "2",
      url: "https://metadata.example/stats?sid=2&json=1",
    });

    expect(response).toMatchObject({
      data: {
        artist: "Artist",
        metadataSource: "shoutcast-status",
        title: "Title",
      },
      ok: true,
    });
    expect(calls).toEqual(["https://metadata.example/stats?sid=2&json=1"]);
  });

  test.each([
    [
      { "icy-genre": "various", "icy-name": "LibreTime!" },
      "radio - Rotation",
      {
        artist: undefined,
        channelName: undefined,
        genre: undefined,
        title: "Rotation",
      },
    ],
    [
      { "icy-genre": "Jazz", "icy-name": "78cxy6wkxtzuv" },
      "DJ Green Giant - DJ Green Giant",
      {
        artist: undefined,
        channelName: undefined,
        genre: "Jazz",
        title: "DJ Green Giant",
      },
    ],
    [
      { "icy-genre": "The Art of Listening", "icy-name": "Resonance Extra" },
      "x.y FM #12 - Resonance EXTRA",
      {
        artist: undefined,
        channelName: "Resonance Extra",
        genre: "The Art of Listening",
        title: "x.y FM #12",
      },
    ],
  ])(
    "drops ICY placeholder values: %j",
    async (headers, rawTitle, expected) => {
      const streamUrl = "https://radio.example/live";
      const retrieval = createRadioMetadataRetrieval({
        runtime: makeMetadataRuntime(() =>
          Promise.resolve(icyResponse(rawTitle, 4, headers))
        ),
        now: () => 1000,
      });

      const response = await retrieval.retrieve(streamUrl, { kind: "icy" });

      expect(response.ok).toBe(true);
      if (response.ok) {
        expect(response.data.metadataSource).toBe("icy");
        expect(response.data.title).toBe(expected.title);
        expect(response.data.artist).toBe(expected.artist);
        expect(response.data.genre).toBe(expected.genre);
        expect(response.data.channelName).toBe(expected.channelName);
      }
    }
  );

  test("drops Icecast status placeholder values", async () => {
    const retrieval = createRadioMetadataRetrieval({
      runtime: makeMetadataRuntime(() =>
        Promise.resolve(
          jsonResponse({
            icestats: {
              source: {
                artist: "radio",
                genre: "various",
                listenurl: "https://radio.example/live",
                server_name: "LibreTime!",
                title: "Rotation",
              },
            },
          })
        )
      ),
      now: () => 1000,
    });

    const response = await retrieval.retrieve("https://radio.example/live", {
      kind: "icecast-status",
    });

    expect(response.ok).toBe(true);
    if (response.ok) {
      expect(response.data.metadataSource).toBe("icecast-status-json");
      expect(response.data.artist).toBeUndefined();
      expect(response.data.genre).toBeUndefined();
      expect(response.data.channelName).toBeUndefined();
      expect(response.data.title).toBe("Rotation");
    }
  });

  test("keeps DNS validation active on metadataRuntime even when globalThis.fetch is wrapped later", async () => {
    const originalFetch = globalThis.fetch;
    const requestedUrls: string[] = [];
    // Simulate instrumentation (such as Sentry) replacing globalThis.fetch after module load.
    globalThis.fetch = Object.assign(
      (input: RequestInfo | URL): Promise<Response> => {
        const url = input instanceof Request ? input.url : String(input);
        requestedUrls.push(url);
        if (url.includes("dns-query")) {
          return Promise.resolve(
            new Response("resolver unavailable", { status: 503 })
          );
        }
        return Promise.resolve(jsonResponse({}));
      },
      { preconnect: originalFetch.preconnect }
    );
    try {
      const retrieval = createRadioMetadataRetrieval({
        runtime: metadataRuntime,
        now: () => 1000,
      });
      const response = await retrieval.retrieve(
        "https://wrapped-fetch-dns-check.invalid/live",
        {
          kind: "airtime-live-info",
          urls: ["https://wrapped-fetch-dns-check.invalid/api/live-info-v2"],
        }
      );
      expect(response).toMatchObject({
        error: { code: "RADIO_METADATA_HOSTNAME_RESOLUTION_FAILED" },
        ok: false,
      });
      expect(requestedUrls.some((url) => url.includes("dns-query"))).toBe(true);
      expect(
        requestedUrls.some(
          (url) => new URL(url).hostname === "wrapped-fetch-dns-check.invalid"
        )
      ).toBe(false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
