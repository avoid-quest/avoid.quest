import { YouTube } from "@avoid.quest/sources/youtube";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { vi } from "vitest";

import { layer } from "@/lib/runtime";

import {
  getYouTubeClient,
  resolveYouTubeItem,
  resolveYouTubeStream,
  searchYouTube,
} from "./client";

const VIDEO_ID = "abcdefghijk";
const MEDIA_URL = "https://media.piped.example/audio.webm";

function piped(host: string) {
  return { kind: "piped" as const, url: `https://${host}` };
}

function requestUrl(input: RequestInfo | URL): string {
  return input instanceof Request ? input.url : String(input);
}

function neverAnswers(init?: RequestInit): Promise<Response> {
  return new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), {
      once: true,
    });
  });
}

/** A Piped instance at `api.piped.example` whose one track answers its probe. */
function pipedSite(url: string): Response {
  if (url.includes("/search?")) {
    return Response.json({
      items: [
        {
          duration: 125,
          thumbnail: "https://media.piped.example/thumb.jpg",
          title: "Browser Track",
          type: "stream",
          uploaderName: "Browser Artist",
          url: `/watch?v=${VIDEO_ID}`,
          views: 1200,
        },
      ],
    });
  }
  if (url.endsWith(`/streams/${VIDEO_ID}`)) {
    return Response.json({
      audioStreams: [
        {
          bitrate: 128_000,
          codec: "opus",
          mimeType: "audio/webm",
          url: MEDIA_URL,
        },
      ],
      duration: 125,
      livestream: false,
      thumbnailUrl: "https://media.piped.example/thumb.jpg",
      title: "Browser Track",
      uploader: "Browser Artist",
    });
  }
  if (url === MEDIA_URL) {
    return new Response(new Uint8Array([1]), {
      headers: { "Content-Type": "audio/webm" },
      status: 206,
    });
  }
  return new Response("unexpected", { status: 500 });
}

describe("YouTube on Kit's pool", () => {
  it.effect("searches, loads a video and resolves its probed stream", () =>
    Effect.gen(function* () {
      const sent: { url: string; init?: RequestInit }[] = [];
      vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
        sent.push({ init, url: requestUrl(input) });
        return Promise.resolve(pipedSite(requestUrl(input)));
      });

      expect(yield* searchYouTube("ambient", "songs")).toEqual([
        {
          author: "Browser Artist",
          duration: 125,
          thumbnail: `https://i.ytimg.com/vi/${VIDEO_ID}/hqdefault.jpg`,
          title: "Browser Track",
          videoId: VIDEO_ID,
        },
      ]);
      expect(
        yield* resolveYouTubeItem({
          kind: "video",
          url: `https://www.youtube.com/watch?v=${VIDEO_ID}`,
          videoId: VIDEO_ID,
        })
      ).toMatchObject({
        metadata: {
          itemType: "video",
          name: "Browser Track",
          videoId: VIDEO_ID,
        },
        streamUrl: MEDIA_URL,
        success: true,
      });
      expect(yield* resolveYouTubeStream(VIDEO_ID)).toBe(MEDIA_URL);
      // The browser sends no credentials or referrer, and follows no redirect.
      expect(sent[0]?.init).toMatchObject({
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "no-referrer",
      });
    }).pipe(
      Effect.provideService(YouTube.Servers, [piped("api.piped.example")]),
      Effect.provide(layer)
    )
  );

  it.effect(
    "fails as every configured provider, keeping the last failure",
    () =>
      Effect.gen(function* () {
        vi.spyOn(globalThis, "fetch").mockImplementation(() =>
          Promise.resolve(new Response("upstream unavailable", { status: 500 }))
        );
        const error = yield* Effect.flip(resolveYouTubeStream(VIDEO_ID));
        expect(error).toMatchObject({
          errors: [{ code: "http", status: 500 }],
          message: "Every configured YouTube provider failed",
          name: "YouTubeProviderAggregateError",
        });
      }).pipe(
        Effect.provideService(YouTube.Servers, [
          piped("first.example"),
          piped("second.example"),
        ]),
        Effect.provide(layer)
      )
  );

  it.effect(
    "gives each request five seconds before the next instance answers",
    () =>
      Effect.gen(function* () {
        vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
          const url = requestUrl(input);
          return url.startsWith("https://stalled.example")
            ? neverAnswers(init)
            : Promise.resolve(pipedSite(url));
        });
        const fiber = yield* Effect.forkChild(resolveYouTubeStream(VIDEO_ID));
        yield* TestClock.adjust(4999);
        expect(fiber.pollUnsafe()).toBeUndefined();
        yield* TestClock.adjust(1);
        expect(yield* Fiber.join(fiber)).toBe(MEDIA_URL);
      }).pipe(
        Effect.provideService(YouTube.Servers, [
          piped("stalled.example"),
          piped("api.piped.example"),
        ]),
        Effect.provide(layer)
      )
  );

  it.effect("gives the whole operation thirty seconds", () =>
    Effect.gen(function* () {
      vi.spyOn(globalThis, "fetch").mockImplementation((_input, init) =>
        neverAnswers(init)
      );
      const fiber = yield* Effect.forkChild(
        Effect.flip(searchYouTube("ambient", "videos"))
      );
      yield* TestClock.adjust(29_999);
      expect(fiber.pollUnsafe()).toBeUndefined();
      yield* TestClock.adjust(1);
      expect(yield* Fiber.join(fiber)).toMatchObject({
        message: "YouTube provider pool timed out",
      });
    }).pipe(
      // Seven stalled instances would take 35 s at five seconds each.
      Effect.provideService(
        YouTube.Servers,
        [1, 2, 3, 4, 5, 6, 7].map((n) => piped(`stalled-${n}.example`))
      ),
      Effect.provide(layer)
    )
  );

  // The client is the Promise boundary: a plain test, as its callers see it.
  it("rejects a channel link and stops at the caller's abort", async () => {
    const client = getYouTubeClient();
    await expect(
      client.resolveItem("https://www.youtube.com/@burial")
    ).rejects.toMatchObject({
      message: "Unsupported YouTube URL. Expected a video or playlist.",
    });

    vi.spyOn(globalThis, "fetch").mockImplementation((_input, init) =>
      neverAnswers(init)
    );
    const controller = new AbortController();
    const reason = new DOMException("Search replaced", "AbortError");
    const pending = client.search("ambient", "songs", controller.signal);
    controller.abort(reason);
    await expect(pending).rejects.toBe(reason);
  });
});
