import { afterEach, describe, expect, jest, mock, test } from "bun:test";

import { abortReason } from "@/lib/abort";
import { urlOf } from "@/lib/metadata/test-network";

import {
  CURATED_YOUTUBE_PROVIDERS,
  createCuratedYouTubeClient,
  YouTubeProviderUnavailableError,
} from "./client";

function pendingUntilAborted(init?: RequestInit): Promise<Response> {
  return new Promise<Response>((_resolve, reject) => {
    const signal = init?.signal;
    const rejectAbort = () => signal && reject(abortReason(signal));
    if (signal?.aborted) {
      rejectAbort();
    } else {
      signal?.addEventListener("abort", rejectAbort, { once: true });
    }
  });
}

describe("curated YouTube client", () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  test("asks kit's default YouTube providers, the slowest last", () => {
    expect(CURATED_YOUTUBE_PROVIDERS).toEqual([
      {
        baseUrl: "https://invidious.nikkosphere.com",
        id: "invidious-nikkosphere",
        kind: "invidious",
      },
      {
        baseUrl: "https://yt.chocolatemoo53.com",
        id: "invidious-chocolatemoo",
        kind: "invidious",
        mediaRedirectOrigins: [
          "https://yt.chocolatemoo53.com",
          "https://yt-comp1.chocolatemoo53.com",
          "https://yt-comp2.chocolatemoo53.com",
          "https://yt-comp3.chocolatemoo53.com",
          "https://yt-comp4.chocolatemoo53.com",
          "https://yt-comp5.chocolatemoo53.com",
          "https://yt-comp6.chocolatemoo53.com",
        ],
      },
      {
        baseUrl: "https://y.com.sb",
        id: "invidious-y-com-sb",
        kind: "invidious",
      },
      {
        baseUrl: "https://invidious.ducks.party",
        id: "invidious-ducks",
        kind: "invidious",
      },
      {
        baseUrl: "https://pipedapi.ducks.party",
        id: "piped-ducks",
        kind: "piped",
      },
      {
        baseUrl: "https://api.piped.private.coffee",
        id: "piped-private-coffee",
        kind: "piped",
      },
    ]);
    expect(createCuratedYouTubeClient().providers).toEqual(
      CURATED_YOUTUBE_PROVIDERS.map(({ id, kind }) => ({ id, kind }))
    );
  });

  test("a songs search doesn't wait for the slowest provider first", async () => {
    const asked: string[] = [];
    const client = createCuratedYouTubeClient(CURATED_YOUTUBE_PROVIDERS, {
      fetchImpl: ((input: string | URL | Request) => {
        asked.push(new URL(urlOf(input)).hostname);
        return Promise.resolve(Response.json({ items: [] }));
      }) as unknown as typeof fetch,
    });

    await client.search("kraftwerk");

    expect(asked).toEqual(["pipedapi.ducks.party"]);
  });

  test("fails closed when no curated provider remains", () => {
    expect(() => createCuratedYouTubeClient([])).toThrow(
      YouTubeProviderUnavailableError
    );
  });

  test("falls back to Chocolatemoo and returns its verified companion URL", async () => {
    const hosts: string[] = [];
    const companionUrl = "https://yt-comp4.chocolatemoo53.com/videoplayback";
    const fetchImpl = mock((input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(urlOf(input));
      hosts.push(url.host);
      if (url.host !== "yt.chocolatemoo53.com") {
        return Promise.resolve(new Response("unavailable", { status: 503 }));
      }
      if (new Headers(init?.headers).has("Range")) {
        if (init?.redirect !== "follow") {
          return Promise.reject(new TypeError("Unexpected redirect"));
        }
        const response = new Response(new Uint8Array([1]), {
          headers: {
            "Content-Length": "65536",
            "Content-Type": "audio/webm",
          },
          status: 206,
        });
        Object.defineProperty(response, "url", { value: companionUrl });
        return Promise.resolve(response);
      }
      expect(init?.redirect).toBe("error");
      return Promise.resolve(
        Response.json({
          adaptiveFormats: [
            {
              bitrate: "128000",
              type: "audio/webm",
              url: "/videoplayback",
            },
          ],
          author: "Artist",
          lengthSeconds: 180,
          liveNow: false,
          title: "Track",
          videoId: "abcdefghijk",
          videoThumbnails: [],
        })
      );
    });
    const client = createCuratedYouTubeClient(CURATED_YOUTUBE_PROVIDERS, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    await expect(
      client.resolveItem("https://youtube.com/watch?v=abcdefghijk")
    ).resolves.toMatchObject({
      metadata: { streamUrl: companionUrl },
      streamUrl: companionUrl,
    });
    expect(hosts).toEqual([
      "invidious.nikkosphere.com",
      "yt.chocolatemoo53.com",
      "yt.chocolatemoo53.com",
      "yt.chocolatemoo53.com",
    ]);
  });

  test("bounds the complete failover operation", async () => {
    jest.useFakeTimers();
    const fetchImpl = mock((_input: RequestInfo | URL, init?: RequestInit) =>
      pendingUntilAborted(init)
    );
    const client = createCuratedYouTubeClient(
      [
        { baseUrl: "https://first.example", id: "first", kind: "piped" },
        { baseUrl: "https://second.example", id: "second", kind: "piped" },
      ],
      {
        fetchImpl: fetchImpl as unknown as typeof fetch,
        operationTimeoutMs: 10,
        timeoutMs: 1000,
        verifyMedia: false,
      }
    );

    const answer = expect(client.search("ambient", "songs")).rejects.toThrow(
      "YouTube provider pool timed out"
    );
    await jest.advanceTimersByTimeAsync(10);
    await answer;
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test("gives every provider a turn during two-stage resolution", async () => {
    jest.useFakeTimers();
    const requests: string[] = [];
    const providers = [1, 2, 3, 4, 5].map((index) => ({
      baseUrl: `https://api.provider-${index}.example`,
      id: `provider-${index}`,
      kind: "piped" as const,
    }));
    const fetchImpl = mock(
      (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const url = urlOf(input);
        requests.push(url);
        if (url.includes("/streams/")) {
          const providerHost = new URL(url).host;
          const providerIndex = providerHost.split("-")[1]?.split(".")[0];
          return Promise.resolve(
            Response.json({
              audioStreams: [
                {
                  bitrate: 128_000,
                  codec: "opus",
                  mimeType: "audio/webm",
                  url: `https://media.provider-${providerIndex}.example/audio.webm`,
                },
              ],
              duration: 125,
              livestream: false,
              thumbnailUrl: "https://i.ytimg.com/vi/abcdefghijk/default.jpg",
              title: "Track",
              uploader: "Artist",
            })
          );
        }
        return pendingUntilAborted(init);
      }
    );
    const client = createCuratedYouTubeClient(providers, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      operationTimeoutMs: 100,
      timeoutMs: 10,
    });

    const answer = expect(client.resolveStream("abcdefghijk")).rejects.toThrow(
      "Every configured YouTube provider failed"
    );
    // Ten for each of the five.
    await jest.advanceTimersByTimeAsync(50);
    await answer;
    expect(requests.filter((url) => url.includes("/streams/"))).toHaveLength(5);
    expect(
      requests.filter((url) => url.includes("media.provider-"))
    ).toHaveLength(5);
  });

  test("asks every server once, and is done when none answers in time", async () => {
    jest.useFakeTimers();
    const client = createCuratedYouTubeClient(undefined, {
      fetchImpl: mock((_input: string | URL | Request, init?: RequestInit) =>
        pendingUntilAborted(init)
      ) as unknown as typeof fetch,
      timeoutMs: 10,
    });
    const answer = expect(
      client.resolveStream("abcdefghijk")
    ).rejects.toMatchObject({
      errors: CURATED_YOUTUBE_PROVIDERS.map(() => ({ code: "timeout" })),
      isUnreachable: false,
    });
    await jest.advanceTimersByTimeAsync(10 * CURATED_YOUTUBE_PROVIDERS.length);
    await answer;
  });

  test.each([
    {
      code: "media-unplayable",
      isUnreachable: false,
      sound: () => Promise.resolve(new Response("no", { status: 403 })),
    },
    {
      code: "network-or-cors",
      isUnreachable: true,
      sound: () => Promise.reject(new TypeError("Failed to fetch")),
    },
  ])("tells refused sound from no answer: $code", async (expected) => {
    const client = createCuratedYouTubeClient(undefined, {
      fetchImpl: mock((input: string | URL | Request) =>
        urlOf(input).includes("/sound")
          ? expected.sound()
          : Promise.resolve(
              urlOf(input).includes("/streams/")
                ? Response.json({
                    audioStreams: [
                      {
                        bitrate: 128_000,
                        codec: "opus",
                        mimeType: "audio/webm",
                        url: `${new URL(urlOf(input)).origin}/sound.webm`,
                      },
                    ],
                    duration: 125,
                    livestream: false,
                    title: "Track",
                    uploader: "Artist",
                  })
                : Response.json({
                    adaptiveFormats: [
                      {
                        bitrate: "128000",
                        type: 'audio/webm; codecs="opus"',
                        url: `${new URL(urlOf(input)).origin}/sound.webm`,
                      },
                    ],
                    lengthSeconds: 125,
                    title: "Track",
                    videoId: "abcdefghijk",
                  })
            )
      ) as unknown as typeof fetch,
    });
    await expect(client.resolveStream("abcdefghijk")).rejects.toMatchObject({
      errors: CURATED_YOUTUBE_PROVIDERS.map(() => ({ code: expected.code })),
      isUnreachable: expected.isUnreachable,
    });
  });

  test("rejects an invalid pool timeout", () => {
    expect(() =>
      createCuratedYouTubeClient(CURATED_YOUTUBE_PROVIDERS, {
        operationTimeoutMs: 0,
      })
    ).toThrow("YouTube provider pool timeout is invalid");
  });

  // RADIO-25: synthetic browser pool outage (HTTP 500 + Failed to fetch).
  test("aggregates curated resolveItem failures across HTTP 500 and fetch errors", async () => {
    const hosts = [
      "provider-1.example",
      "provider-2.example",
      "provider-3.example",
      "provider-4.example",
    ] as const;
    const fetchImpl = mock((input: RequestInfo | URL) => {
      const { host } = new URL(urlOf(input));
      if (host === hosts[0] || host === hosts[2]) {
        return Promise.resolve(
          new Response("upstream unavailable", { status: 500 })
        );
      }
      return Promise.reject(new TypeError("Failed to fetch"));
    });
    const client = createCuratedYouTubeClient(
      hosts.map((host, index) => ({
        baseUrl: `https://${host}`,
        id: `provider-${index + 1}`,
        kind: index === 0 ? ("piped" as const) : ("invidious" as const),
      })),
      {
        fetchImpl: fetchImpl as unknown as typeof fetch,
        verifyMedia: false,
      }
    );

    await expect(
      client.resolveItem("https://youtube.com/watch?v=abcdefghijk")
    ).rejects.toMatchObject({
      errors: [
        { code: "http", providerId: "provider-1", status: 500 },
        { code: "network-or-cors", providerId: "provider-2" },
        { code: "http", providerId: "provider-3", status: 500 },
        { code: "network-or-cors", providerId: "provider-4" },
      ],
      message: "Every configured YouTube provider failed",
      name: "YouTubeProviderAggregateError",
    });
    expect(fetchImpl.mock.calls.length).toBeGreaterThanOrEqual(4);
  });

  test("searches and resolves through a curated browser provider", async () => {
    const fetchImpl = mock((input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url.includes("/search?")) {
        return Promise.resolve(
          Response.json({
            items: [
              {
                duration: 125,
                thumbnail: "https://media.example/thumb.jpg",
                title: "Browser Track",
                type: "stream",
                uploaderName: "Browser Artist",
                url: "/watch?v=abcdefghijk",
                views: 1200,
              },
            ],
          })
        );
      }
      if (url.endsWith("/streams/abcdefghijk")) {
        return Promise.resolve(
          Response.json({
            audioStreams: [
              {
                bitrate: 128_000,
                codec: "opus",
                mimeType: "audio/webm",
                url: "https://proxy.piped.example/audio.webm",
              },
            ],
            duration: 125,
            livestream: false,
            thumbnailUrl: "https://proxy.piped.example/thumb.jpg",
            title: "Browser Track",
            uploader: "Browser Artist",
          })
        );
      }
      return Promise.reject(new Error(`Unexpected provider request: ${url}`));
    });
    const client = createCuratedYouTubeClient(
      [{ baseUrl: "https://api.piped.example", id: "piped", kind: "piped" }],
      { fetchImpl: fetchImpl as unknown as typeof fetch, verifyMedia: false }
    );

    await expect(client.search("ambient", "songs")).resolves.toHaveLength(1);
    await expect(client.resolveStream("abcdefghijk")).resolves.toBe(
      "https://proxy.piped.example/audio.webm"
    );
  });

  test.each([
    ["AppleWebKit/605.1.15 Version/27.0 Safari/605.1.15", "aac.m4a"],
    ["AppleWebKit/537.36 Chrome/139.0", "opus.webm"],
  ])("takes the sound that %s can mix", async (userAgent, expected) => {
    const before = navigator.userAgent;
    Object.defineProperty(navigator, "userAgent", {
      configurable: true,
      value: userAgent,
    });
    const audioStreams = [
      { codec: "opus", mimeType: "audio/webm", name: "opus.webm" },
      { codec: "mp4a.40.2", mimeType: "audio/mp4", name: "aac.m4a" },
    ].map(({ name, ...stream }) => ({
      ...stream,
      bitrate: 128_000,
      url: `https://proxy.piped.example/${name}`,
    }));
    const client = createCuratedYouTubeClient(
      [{ baseUrl: "https://api.piped.example", id: "piped", kind: "piped" }],
      {
        fetchImpl: mock(() =>
          Promise.resolve(
            Response.json({
              audioStreams,
              duration: 125,
              livestream: false,
              title: "Track",
              uploader: "Artist",
            })
          )
        ) as unknown as typeof fetch,
        verifyMedia: false,
      }
    );
    try {
      await expect(client.resolveStream("abcdefghijk")).resolves.toBe(
        `https://proxy.piped.example/${expected}`
      );
    } finally {
      Object.defineProperty(navigator, "userAgent", {
        configurable: true,
        value: before,
      });
    }
  });

  test("fails over song search from Piped to Invidious providers", async () => {
    const requests: string[] = [];
    const fetchImpl = mock((input: RequestInfo | URL) => {
      const url = urlOf(input);
      requests.push(url);
      if (url.includes("api.piped.example")) {
        return Promise.resolve(new Response("unavailable", { status: 503 }));
      }
      return Promise.resolve(
        Response.json([
          {
            author: "Invidious Artist",
            lengthSeconds: 210,
            title: "Fallback Song",
            type: "video",
            videoId: "abcdefghijk",
            videoThumbnails: [{ url: "https://media.example/thumb.jpg" }],
          },
        ])
      );
    });
    const client = createCuratedYouTubeClient(
      [
        {
          baseUrl: "https://invidious.example",
          id: "invidious-1",
          kind: "invidious",
        },
        { baseUrl: "https://api.piped.example", id: "piped-1", kind: "piped" },
      ],
      { fetchImpl: fetchImpl as unknown as typeof fetch, verifyMedia: false }
    );

    await expect(client.search("ambient", "songs")).resolves.toEqual([
      {
        author: "Invidious Artist",
        duration: 210,
        thumbnail: "https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg",
        title: "Fallback Song",
        videoId: "abcdefghijk",
      },
    ]);
    expect(requests.map((url) => new URL(url).host)).toEqual([
      "api.piped.example",
      "invidious.example",
    ]);
  });

  test("fails over when a stream probe returns an empty or stalled body", async () => {
    const fetchImpl = mock((input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url.includes("/streams/")) {
        const { host } = new URL(url);
        return Promise.resolve(
          Response.json({
            audioStreams: [
              {
                bitrate: 128_000,
                codec: "opus",
                mimeType: "audio/webm",
                url: `https://media.${host}/audio.webm`,
              },
            ],
            duration: 125,
            livestream: false,
            thumbnailUrl: "https://i.ytimg.com/vi/abcdefghijk/default.jpg",
            title: "Track",
            uploader: "Artist",
          })
        );
      }
      if (url === "https://media.empty.example/audio.webm") {
        return Promise.resolve(
          new Response(null, {
            headers: { "Content-Type": "audio/webm" },
            status: 206,
          })
        );
      }
      if (url === "https://media.stalled.example/audio.webm") {
        const stalledBody = new ReadableStream<Uint8Array>({
          start() {
            // Intentionally never enqueues bytes.
          },
        });
        return Promise.resolve(
          new Response(stalledBody, {
            headers: { "Content-Type": "audio/webm" },
            status: 206,
          })
        );
      }
      return Promise.resolve(
        new Response(new Uint8Array([1]), {
          headers: { "Content-Type": "audio/webm" },
          status: 206,
        })
      );
    });
    const client = createCuratedYouTubeClient(
      [
        { baseUrl: "https://empty.example", id: "empty", kind: "piped" },
        { baseUrl: "https://stalled.example", id: "stalled", kind: "piped" },
        { baseUrl: "https://healthy.example", id: "healthy", kind: "piped" },
      ],
      {
        fetchImpl: fetchImpl as unknown as typeof fetch,
        operationTimeoutMs: 500,
        timeoutMs: 25,
      }
    );

    await expect(client.resolveStream("abcdefghijk")).resolves.toBe(
      "https://media.healthy.example/audio.webm"
    );
  });
});
