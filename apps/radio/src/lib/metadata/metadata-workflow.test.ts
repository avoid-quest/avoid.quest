import { afterEach, describe, expect, setSystemTime, test } from "bun:test";

import { standIn } from "@/lib/test-values";

import { createRadioMetadataWorkflow } from "./metadata-workflow";
import { testNetwork, testStore } from "./test-network";
import type { RadioMetadataResponse } from "./types";

const STREAM = "https://radio.example/live.mp3";
const NTS_LIVE = "https://www.nts.live/api/v2/live";

type Params = Record<string, string | string[]>;
type Dependencies = Parameters<typeof createRadioMetadataWorkflow>[0];

/** A Worker that answers now-playing requests; each one starts knowing nothing. */
function worker(dependencies: Dependencies) {
  const workflow = createRadioMetadataWorkflow({
    captureError: () => {
      throw new Error("Nothing unexpected should happen");
    },
    ...dependencies,
  });
  return async (params: Params) => {
    const query = new URLSearchParams();
    for (const [name, value] of Object.entries(params)) {
      for (const item of [value].flat()) {
        query.append(name, item);
      }
    }
    const response = await workflow.handle({
      origin: "https://radio.avoid.quest",
      request: new Request(
        `https://radio.avoid.quest/api/radio-metadata?${query}`
      ),
      requestId: "request-1",
    });
    const body: RadioMetadataResponse = await response.json();
    return { body, response, status: response.status };
  };
}

const codeOf = (body: RadioMetadataResponse) =>
  body.ok ? body.data.title : body.error.code;

const airtime = (...urls: string[]) => ({
  kind: "airtime-live-info",
  metadataUrl: urls,
  url: STREAM,
});

/** A stream that names this song between its sound. */
function icyResponse(song: string): Response {
  const text = new TextEncoder().encode(`StreamTitle='${song}';`);
  const blocks = Math.ceil(text.byteLength / 16);
  const body = new Uint8Array(4 + 1 + blocks * 16);
  body[4] = blocks;
  body.set(text, 5);
  return new Response(body, { headers: { "icy-metaint": "4" } });
}

const status = (code: number) => new Response(null, { status: code });
const redirectInside = () =>
  new Response(null, {
    headers: { location: "http://127.0.0.1/private" },
    status: 302,
  });

afterEach(() => {
  setSystemTime();
});

const page = () => new Response("<!doctype html><title>Fm</title>");

describe("radio metadata API", () => {
  test("keeps the JSON that other players read by station ID", async () => {
    const now = Date.parse("2026-10-23T12:50:00Z");
    setSystemTime(now);
    const { calls, fetchImpl } = testNetwork(() =>
      Response.json({
        results: [
          {
            channel_name: "1",
            now: {
              broadcast_title: "Host - Broadcast",
              end_timestamp: "2026-10-23T13:00:00Z",
              start_timestamp: "2026-10-23T12:00:00Z",
            },
          },
        ],
      })
    );
    const { body, response } = await worker({ fetchImpl })({
      kind: "icy",
      stationId: "avoid-radio-nts-radio-channel-1",
      url: "https://untrusted.example/override",
    });
    expect(body).toEqual({
      data: {
        artist: "Host",
        artworkUrl: null,
        channelId: "avoid-radio-nts-radio-channel-1",
        channelName: "NTS Radio | Channel 1",
        channelUrl: "https://streams.radiomast.io/nts1",
        endsAt: now + 600_000,
        expiresAt: now + 600_000,
        isLive: true,
        metadataSource: "nts-live-api",
        rawTitle: "Host - Broadcast",
        sampledAt: now,
        source: "nts-live-api",
        startedAt: now - 3_000_000,
        stationDescription: null,
        stationName: "NTS Radio | Channel 1",
        streamUrl: "https://streams.radiomast.io/nts1",
        title: "Broadcast",
      },
      ok: true,
      refreshAfterMs: 600_000,
    });
    expect(calls).toEqual([NTS_LIVE]);
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "access-control-allow-origin": "https://radio.avoid.quest",
      "cache-control": "private, no-store",
      "x-request-id": "request-1",
    });
  });

  test("answers from what another Worker read, until the show ends", async () => {
    const start = Date.parse("2026-10-23T12:00:00Z");
    setSystemTime(start);
    const { store, ttls } = testStore();
    const { calls, fetchImpl } = testNetwork(() =>
      Response.json({ current: { name: `Track ${calls.length}` } })
    );
    const request = airtime("https://metadata.example/live-info");
    const first = await worker({ fetchImpl, store })(request);
    expect(first.body).toMatchObject({
      data: { title: "Track 1" },
      refreshAfterMs: 900_000,
    });
    expect(ttls).toEqual([900_000]);

    setSystemTime(start + 899_000);
    const other = worker({ fetchImpl, store });
    const repeated: { body: object } = await other(request);
    expect(repeated.body).toEqual({
      ...first.body,
      refreshAfterMs: 1000,
    });
    const elsewhere = await other(airtime("https://other.example/live-info"));
    expect(codeOf(elsewhere.body)).toBe("Track 2");

    setSystemTime(start + 900_000);
    const later = await other(request);
    expect(codeOf(later.body)).toBe("Track 3");
  });

  test("stores no failure for others", async () => {
    const { store, ttls } = testStore();
    const { fetchImpl } = testNetwork(() => status(503));
    const { body, status: code } = await worker({ fetchImpl, store })(
      airtime("https://metadata.example/live-info")
    );
    expect([code, codeOf(body)]).toEqual([
      502,
      "RADIO_METADATA_UPSTREAM_ERROR",
    ]);
    expect(ttls).toEqual([]);
  });

  test("reads each saved kind of now-playing source", async () => {
    const song = { artist: "Gatto", title: "Misterioso" };
    const { calls, fetchImpl } = testNetwork((url) =>
      url === STREAM
        ? icyResponse("Gatto - Misterioso")
        : Response.json({
            icestats: {
              source: { listenurl: STREAM, title: "Gatto - Misterioso" },
            },
            now_playing: { song },
            songtitle: "Gatto - Misterioso",
          })
    );
    const read = worker({ fetchImpl });
    const metadataUrl = "https://status.example/now.json";
    for (const [params, asked] of [
      [{ kind: "icy" }, STREAM],
      [{ kind: "icecast-status", metadataUrl }, metadataUrl],
      [{ kind: "icecast-status" }, "https://radio.example/status-json.xsl"],
      [{ kind: "azuracast-now-playing", metadataUrl }, metadataUrl],
      [{ kind: "shoutcast-status", metadataUrl }, metadataUrl],
      [
        { kind: "shoutcast-status", sid: "3" },
        "https://radio.example/stats?sid=3&json=1",
      ],
    ] as const) {
      calls.length = 0;
      const { body } = await read({ ...params, url: STREAM });
      expect(body).toMatchObject({
        data: { rawTitle: "Gatto - Misterioso" },
        ok: true,
      });
      expect(calls).toEqual([asked]);
    }
  });

  test("knows the kinds that name one of its own stations", async () => {
    const { calls, fetchImpl } = testNetwork(() => status(503));
    const read = worker({ fetchImpl });
    for (const [params, host] of [
      [{ channel: "1", kind: "nts-live-api" }, "www.nts.live"],
      [{ channel: "2", kind: "nts-live-api" }, "www.nts.live"],
      [{ kind: "lyl-api" }, "strapi.lyl.live"],
      [{ kind: "hkcr-schedule" }, "cms.hkcr.live"],
      [{ kind: "radio-alhara-api" }, "ch2.radioalhara.net"],
      [{ kind: "radio-blackout-api" }, "radioblackout.org"],
      [{ kind: "resonance-extra-api" }, "x.resonance.fm"],
    ] as const) {
      calls.length = 0;
      await read({ ...params, url: STREAM });
      expect(new URL(calls[0] ?? "").hostname).toBe(host);
      expect(calls).not.toContain(STREAM);
    }
  });

  test("tells the two NTS channels apart", async () => {
    const { fetchImpl } = testNetwork(() =>
      Response.json({
        results: ["1", "2"].map((channel_name) => ({
          channel_name,
          now: { broadcast_title: `Show ${channel_name}` },
        })),
      })
    );
    const read = worker({ fetchImpl });
    for (const channel of ["1", "2"]) {
      const { body } = await read({
        channel,
        kind: "nts-live-api",
        url: STREAM,
      });
      expect(codeOf(body)).toBe(`Show ${channel}`);
    }
  });

  test("tries each Airtime address, then the stream's own title", async () => {
    const { calls, fetchImpl } = testNetwork((url) =>
      url === STREAM ? icyResponse("Burial - Archangel") : status(404)
    );
    const one = "https://one.example/live-info";
    const two = "https://two.example/live-info";
    const { body } = await worker({ fetchImpl })(airtime(one, two));
    expect(codeOf(body)).toBe("Archangel");
    expect(calls).toEqual([one, two, STREAM]);
  });

  test("uses custom Airtime addresses on a station that it knows", async () => {
    const custom = "https://custom.example/live-info";
    const { calls, fetchImpl } = testNetwork(() =>
      Response.json({ current: { name: "Custom" } })
    );
    const { body } = await worker({ fetchImpl })({
      ...airtime(custom),
      url: "https://radio.syg.ma/audio.mp3",
    });
    expect(codeOf(body)).toBe("Custom");
    expect(calls).toEqual([custom]);
  });

  test("says that a station with nothing to read is unsupported, not broken", async () => {
    const metadataUrl = "https://status.example/now.json";
    const [icecast, icy] = ["icecast-status", "icy"];
    for (const [kind, service, stream] of [
      [icy, page, () => new Response("sound")],
      [icy, page, () => status(404)],
      [icy, page, () => status(403)],
      [icecast, () => status(404), () => new Response("sound")],
      [icecast, page, () => status(404)],
    ] as const) {
      const { fetchImpl } = testNetwork((url) =>
        url === STREAM ? stream() : service()
      );
      const { body, status: code } = await worker({ fetchImpl })({
        kind,
        metadataUrl,
        url: STREAM,
      });
      expect([code, codeOf(body)]).toEqual([200, "RADIO_METADATA_UNSUPPORTED"]);
    }
  });
});

const many = (count: number) =>
  Array.from({ length: count }, (_, i) => `https://s${i}.example/info`);

describe("radio metadata API and private addresses", () => {
  test("stops at a redirect to one, whatever else could answer", async () => {
    const { calls, fetchImpl } = testNetwork((url) =>
      url === STREAM ? icyResponse("Should not - Fall back") : redirectInside()
    );
    const read = worker({ fetchImpl });
    const metadataUrl = "https://status.example/now.json";
    for (const params of [
      airtime(metadataUrl, "https://status.example/second.json"),
      { kind: "azuracast-now-playing", metadataUrl, url: STREAM },
      { kind: "icecast-status", metadataUrl, url: STREAM },
      { kind: "shoutcast-status", metadataUrl, url: STREAM },
    ]) {
      calls.length = 0;
      const { body, status: code } = await read(params);
      expect([code, codeOf(body)]).toEqual([
        400,
        "RADIO_METADATA_INTERNAL_ADDRESS",
      ]);
      expect(calls).toEqual([metadataUrl]);
    }
  });

  test("never connects to a name that leads to one or to nothing", async () => {
    for (const [address, code] of [
      ["10.0.0.8", "RADIO_METADATA_INTERNAL_ADDRESS"],
      [null, "RADIO_METADATA_UPSTREAM_ERROR"],
    ] as const) {
      const { calls, fetchImpl } = testNetwork(() => icyResponse("Secret"), {
        addressOf: () => address,
      });
      const { body } = await worker({ fetchImpl })({
        kind: "icy",
        url: STREAM,
      });
      expect(codeOf(body)).toBe(code);
      expect(calls).toEqual([]);
    }
  });

  test("refuses bad requests before it asks anybody", async () => {
    const { calls, fetchImpl } = testNetwork(() => status(200));
    const read = worker({ fetchImpl });
    const refused: [Params, string][] = [
      [{ kind: "icy" }, "400 RADIO_METADATA_URL_REQUIRED"],
      [
        { kind: "icy", url: "ftp://a.example" },
        "400 RADIO_METADATA_INVALID_URL",
      ],
      [
        { kind: "icy", url: "http://127.0.0.1/" },
        "400 RADIO_METADATA_INTERNAL_ADDRESS",
      ],
      [airtime(...many(6)), "400 RADIO_METADATA_INVALID_URL"],
      [airtime(), "400 RADIO_METADATA_INVALID_URL"],
      [
        airtime("https://one.example/info", "https://one.example/info"),
        "400 RADIO_METADATA_INVALID_URL",
      ],
      [airtime("http://10.0.0.1/info"), "400 RADIO_METADATA_INVALID_URL"],
      [
        { kind: "shoutcast-status", sid: "x", url: STREAM },
        "400 RADIO_METADATA_INVALID_URL",
      ],
      [{ kind: "none", url: STREAM }, "200 RADIO_METADATA_UNSUPPORTED"],
      [{ stationId: "not-exported" }, "404 RADIO_METADATA_UNSUPPORTED"],
      [{ stationId: "" }, "404 RADIO_METADATA_UNSUPPORTED"],
    ];
    for (const [params, expected] of refused) {
      const { body, status: code } = await read(params);
      expect(`${code} ${codeOf(body)}`).toBe(expected);
    }
    expect(calls).toEqual([]);
  });
});

test("reports what it didn't expect, without telling the listener", async () => {
  const reported: unknown[] = [];
  const { fetchImpl } = testNetwork(() => icyResponse("Burial - Archangel"));
  const { body, status: code } = await worker({
    captureError: (error) => {
      reported.push(error);
    },
    fetchImpl,
    // Not a store at all: kit passes over one that fails, not over this.
    store: standIn({}),
  })({ kind: "icy", url: STREAM });
  expect([code, codeOf(body)]).toEqual([502, "RADIO_METADATA_UPSTREAM_ERROR"]);
  expect(reported).toHaveLength(1);
});
