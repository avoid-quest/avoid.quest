import { describe, expect, mock, test } from "bun:test";

import { asFetch } from "@/lib/metadata/test-network";
import { recordOf } from "@/lib/test-values";
import { makeMetadataRuntime } from "@/lib/worker-runtime";

import { handleStationSoundRequest } from "./station-sound";

const ORIGIN = "https://radio.test";
const STATION = "http://station.example/live.mp3";
const MAX_BYTES = 1_000_000;

/** The real rules for public addresses, on a network that answers what the test says. */
const lookUp = (url: URL) =>
  Response.json({
    Answer:
      url.searchParams.get("type") === "A"
        ? [
            {
              data: url.searchParams.get("name")?.startsWith("inside")
                ? "10.0.0.8"
                : "93.184.216.34",
              name: "x",
              TTL: 60,
              type: 1,
            },
          ]
        : [],
    Status: 0,
  });

function setup(answer: () => Response, success = true) {
  const upstream = mock((_url: string | URL | Request, _init?: RequestInit) =>
    Promise.resolve(answer())
  );
  const network = async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    return url.searchParams.has("name") ? lookUp(url) : upstream(input, init);
  };
  const ask = (url: string | null, headers: Record<string, string> = {}) =>
    handleStationSoundRequest(
      new Request(
        `${ORIGIN}/api/station-sound${url === null ? "" : `?url=${encodeURIComponent(url)}`}`,
        {
          headers: {
            "cf-connecting-ip": "203.0.113.10",
            cookie: "secret=1",
            "sec-fetch-site": "same-origin",
            ...headers,
          },
        }
      ),
      {
        "station-sound-rate-limit": {
          limit: () => Promise.resolve({ success }),
        },
      },
      makeMetadataRuntime(asFetch(network))
    );
  return { ask, upstream };
}

const sound = (body: BodyInit | null, type = "audio/mpeg", status = 200) =>
  new Response(body, { headers: { "content-type": type }, status });

async function codeOf(response: Response) {
  const { code } = recordOf(await response.text());
  return `${response.status} ${String(code)}`;
}

const moved = (location: string) =>
  new Response(null, { headers: { location }, status: 302 });

describe("station sound", () => {
  test("hands over the beginning of a station, and lets go of it", async () => {
    let sent = 0;
    const left = Promise.withResolvers<void>();
    const station = new ReadableStream<Uint8Array>({
      cancel: () => left.resolve(),
      pull: (controller) => {
        sent += 1;
        controller.enqueue(new Uint8Array(300_000).fill(sent));
      },
    });
    const { ask, upstream } = setup(() => sound(station));
    const response = await ask(STATION);
    const bytes = new Uint8Array(await response.arrayBuffer());

    expect(bytes.length).toBe(MAX_BYTES);
    expect([bytes[0], bytes.at(-1)]).toEqual([1, 4]);
    await expect(left.promise).resolves.toBeUndefined();
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "cache-control": "no-store",
      "content-disposition": "attachment",
      "content-type": "application/octet-stream",
      "cross-origin-resource-policy": "same-origin",
      "x-content-type-options": "nosniff",
    });
    const headers = new Headers(upstream.mock.calls[0]?.[1]?.headers);
    expect(headers.get("cookie")).toBeNull();
  });

  test("says which answer is a playlist", async () => {
    const { ask } = setup(() =>
      sound("#EXTM3U", "application/x-mpegURL; charset=utf-8")
    );
    const response = await ask("https://station.example/live.m3u8");
    expect(response.headers.get("content-type")).toBe(
      "application/vnd.apple.mpegurl"
    );
    expect(await response.text()).toBe("#EXTM3U");
  });

  test("hands over the middle of a recording, and says how large it is", async () => {
    const { ask, upstream } = setup(
      () =>
        new Response(new Uint8Array(10), {
          headers: {
            "content-range": "bytes 500-509/1000",
            "content-type": "audio/mpeg",
          },
          status: 206,
        })
    );
    const response = await ask(STATION, { range: "bytes=500-" });
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe("bytes 500-509/1000");
    const headers = new Headers(upstream.mock.calls[0]?.[1]?.headers);
    expect(headers.get("range")).toBe("bytes=500-");
  });

  test("is for Radio's own page only", async () => {
    const { ask, upstream } = setup(() => sound("x"));
    for (const site of ["cross-site", "same-site", "none", ""]) {
      expect(await codeOf(await ask(STATION, { "sec-fetch-site": site }))).toBe(
        "403 STATION_SOUND_CROSS_ORIGIN"
      );
    }
    expect(upstream).not.toHaveBeenCalled();
  });

  test("reaches public addresses only", async () => {
    const { ask, upstream } = setup(() => sound("x"));
    for (const url of [
      "http://127.0.0.1/x.mp3",
      "http://169.254.169.254/latest",
      "http://[::1]/x.mp3",
      "http://localhost/x.mp3",
      "http://inside.example/x.mp3",
      "file:///etc/passwd",
      "not an address",
    ]) {
      expect(await codeOf(await ask(url))).toBe(
        "502 STATION_SOUND_UNREACHABLE"
      );
    }
    expect(await codeOf(await ask(null))).toBe(
      "400 STATION_SOUND_URL_REQUIRED"
    );
    expect(upstream).not.toHaveBeenCalled();
  });

  test("follows a station that moved, but not to a private address", async () => {
    const { ask, upstream } = setup(() => moved("http://10.0.0.1/x.mp3"));
    expect(await codeOf(await ask(STATION))).toBe(
      "502 STATION_SOUND_UNREACHABLE"
    );
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  test("hands over nothing but sound", async () => {
    for (const [type, status] of [
      ["text/html", 200],
      ["application/json", 200],
      ["image/png", 200],
      ["application/octet-stream", 200],
      ["", 200],
      ["audio/mpeg", 404],
    ] as const) {
      const { ask } = setup(() => sound("x", type, status));
      expect(await codeOf(await ask(STATION))).toBe(
        "502 STATION_SOUND_UNREACHABLE"
      );
    }
  });

  test("has a limit", async () => {
    const { ask, upstream } = setup(() => sound("x"), false);
    const response = await ask(STATION);
    expect(response.status).toBe(429);
    expect(upstream).not.toHaveBeenCalled();
  });
});
