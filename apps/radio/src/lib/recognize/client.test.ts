import { describe, expect, mock, test } from "bun:test";

import type { AppError } from "@avoid.quest/error";
import { AudioUnsupportedError } from "@avoid.quest/media";
import type { PcmCapture } from "@avoid.quest/media/capture";
import { Effect } from "effect";

import { identifySong, rms } from "./client";
import type { AcquireCapture, IdentifySongOptions } from "./client";

const SAMPLE_RATE = 16_000;
const CAPTURE_SECONDS = 1.5;
const SOURCE = { context: { sampleRate: SAMPLE_RATE } } as unknown as AudioNode;

function tone(seconds: number, amplitude = 0.5): Float32Array {
  const samples = new Float32Array(Math.round(seconds * SAMPLE_RATE));
  let seed = 1;
  for (let i = 0; i < samples.length; i += 1) {
    // A chord plus deterministic noise so the signature has peaks.
    seed = (seed * 16_807) % 2_147_483_647;
    samples[i] =
      amplitude *
      (0.4 * Math.sin((2 * Math.PI * 440 * i) / SAMPLE_RATE) +
        0.3 * Math.sin((2 * Math.PI * 1320 * i) / SAMPLE_RATE) +
        0.3 * (seed / 2_147_483_647 - 0.5));
  }
  return samples;
}

function fakeCapture(samples: Float32Array, bufferedSeconds = CAPTURE_SECONDS) {
  const release = mock(() => undefined);
  const acquired = mock(() => undefined);
  const capture: PcmCapture = {
    bufferedSeconds: () => bufferedSeconds,
    capacitySeconds: CAPTURE_SECONDS,
    clear: () => undefined,
    isActive: () => true,
    node: {} as AudioWorkletNode,
    sampleRate: SAMPLE_RATE,
    snapshot: () => samples.slice(),
  };
  const acquireCapture = mock<AcquireCapture>(() =>
    Effect.acquireRelease(
      Effect.sync(() => {
        acquired();
        return capture;
      }),
      () => Effect.sync(release)
    )
  );
  return { acquireCapture, acquired, release };
}

function jsonResponse(body: unknown, status = 200) {
  return Response.json(body, { status });
}

function run(overrides: Partial<IdentifySongOptions>) {
  return identifySong({
    captureSeconds: CAPTURE_SECONDS,
    maxWaitSeconds: 0.2,
    source: SOURCE,
    ...overrides,
  });
}

async function expectCode(promise: Promise<unknown>, code: string) {
  const error = (await promise.then(
    () => {
      throw new Error("expected a rejection");
    },
    (reason: unknown) => reason
  )) as AppError;
  expect(error.code).toBe(code);
  return error;
}

describe("identifySong", () => {
  test("captures, signs and posts only the signature", async () => {
    const { acquireCapture, release } = fakeCapture(tone(CAPTURE_SECONDS));
    const fetchMock = mock(async (_url: string, _init?: RequestInit) =>
      jsonResponse({
        match: {
          artist: "Artist",
          artworkUrl: "https://is1.example/art.jpg",
          provider: "shazam",
          title: "Song",
          url: "https://www.shazam.com/track/1",
        },
        ok: true,
      })
    );
    const phases: string[] = [];

    const song = await run({
      acquireCapture,
      fetch: fetchMock as unknown as typeof fetch,
      onPhase: (phase) => phases.push(phase),
      workletUrl: "/assets/pcm-capture.js",
    });

    expect(song).toEqual({
      artist: "Artist",
      artworkUrl: "https://is1.example/art.jpg",
      provider: "shazam",
      title: "Song",
      url: "https://www.shazam.com/track/1",
    });
    expect(phases).toEqual(["listening", "identifying"]);
    expect(release).toHaveBeenCalledTimes(1);
    const [, , captureOptions] = acquireCapture.mock.calls[0] ?? [];
    expect(captureOptions).toEqual({
      maxSeconds: CAPTURE_SECONDS,
      workletOptions: { moduleUrl: "/assets/pcm-capture.js" },
    });
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("/api/recognize");
    expect(init?.method).toBe("POST");
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    expect(Object.keys(body).toSorted()).toEqual(["sampleMs", "uri"]);
    expect(String(body.uri)).toStartWith("data:audio/vnd.shazam.sig;base64,");
    expect(body.sampleMs).toBe(1500);
  });

  test("drops non-HTTPS links from a match", async () => {
    const { acquireCapture } = fakeCapture(tone(CAPTURE_SECONDS));
    const song = await run({
      acquireCapture,
      fetch: (async () =>
        jsonResponse({
          match: {
            artworkUrl: "http://insecure.example/art.jpg",
            provider: "shazam",
            title: "Song",
            url: "javascript:alert(1)",
          },
          ok: true,
        })) as unknown as typeof fetch,
    });

    expect(song).toEqual({ provider: "shazam", title: "Song" });
  });

  test("returns null when nothing matched", async () => {
    const { acquireCapture } = fakeCapture(tone(CAPTURE_SECONDS));
    const song = await run({
      acquireCapture,
      fetch: (async () =>
        jsonResponse({ match: null, ok: true })) as unknown as typeof fetch,
    });

    expect(song).toBeNull();
  });

  test("rejects silence before calling the API", async () => {
    const { acquireCapture, release } = fakeCapture(
      new Float32Array(CAPTURE_SECONDS * SAMPLE_RATE)
    );
    const fetchMock = mock(async () => jsonResponse({}));

    await expectCode(
      run({ acquireCapture, fetch: fetchMock as unknown as typeof fetch }),
      "RECOGNIZE_NO_AUDIO"
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledTimes(1);
  });

  test("rejects too little audio after waiting", async () => {
    const { acquireCapture, release } = fakeCapture(tone(0.5), 0.5);
    const fetchMock = mock(async () => jsonResponse({}));

    await expectCode(
      run({ acquireCapture, fetch: fetchMock as unknown as typeof fetch }),
      "RECOGNIZE_NO_AUDIO"
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledTimes(1);
  });

  test.each([
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
  ])(
    "rejects all-%s PCM locally without calling the API",
    async (_label, value) => {
      const { acquireCapture, release } = fakeCapture(
        new Float32Array(Math.round(CAPTURE_SECONDS * SAMPLE_RATE)).fill(value)
      );
      const fetchMock = mock(async () => jsonResponse({}));

      await expectCode(
        run({ acquireCapture, fetch: fetchMock as unknown as typeof fetch }),
        "RECOGNIZE_NO_AUDIO"
      );
      expect(fetchMock).not.toHaveBeenCalled();
      expect(release).toHaveBeenCalledTimes(1);
    }
  );

  test("reports native playback as unsupported", async () => {
    await expectCode(run({ source: null }), "RECOGNIZE_UNSUPPORTED");
  });

  test("reports a missing AudioWorklet as unsupported", async () => {
    const acquireCapture: AcquireCapture = () =>
      Effect.fail(
        new AudioUnsupportedError({
          feature: "AudioWorkletNode",
          message: "nope",
        })
      );

    await expectCode(run({ acquireCapture }), "RECOGNIZE_UNSUPPORTED");
  });

  test("cancelling while listening tears the capture down", async () => {
    const { acquireCapture, acquired, release } = fakeCapture(
      tone(CAPTURE_SECONDS),
      0
    );
    const controller = new AbortController();
    const fetchMock = mock(async () => jsonResponse({}));
    const pending = run({
      acquireCapture,
      fetch: fetchMock as unknown as typeof fetch,
      maxWaitSeconds: 30,
      signal: controller.signal,
    });
    await Bun.sleep(30);
    expect(acquired).toHaveBeenCalledTimes(1);
    controller.abort();

    await expectCode(pending, "RECOGNIZE_ABORTED");
    expect(release).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("cancelling while identifying aborts the request", async () => {
    const { acquireCapture } = fakeCapture(tone(CAPTURE_SECONDS));
    const controller = new AbortController();
    const fetchMock = mock(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError"))
          );
          controller.abort();
        })
    );

    await expectCode(
      run({
        acquireCapture,
        fetch: fetchMock as unknown as typeof fetch,
        signal: controller.signal,
      }),
      "RECOGNIZE_ABORTED"
    );
  });

  test.each([
    [429, "RECOGNIZE_RATE_LIMITED"],
    [504, "RECOGNIZE_TIMEOUT"],
    [502, "RECOGNIZE_UNAVAILABLE"],
    [500, "RECOGNIZE_UNAVAILABLE"],
  ])("maps HTTP %i to %s", async (status, code) => {
    const { acquireCapture } = fakeCapture(tone(CAPTURE_SECONDS));
    const error = await expectCode(
      run({
        acquireCapture,
        fetch: (async () =>
          jsonResponse(
            { code: "X", message: "upstream detail" },
            status
          )) as unknown as typeof fetch,
      }),
      code
    );
    expect(error.safeMessage).not.toContain("upstream detail");
  });

  test("treats a network failure or malformed body as unavailable", async () => {
    const { acquireCapture } = fakeCapture(tone(CAPTURE_SECONDS));

    await expectCode(
      run({
        acquireCapture,
        fetch: (async () => {
          throw new TypeError("offline");
        }) as unknown as typeof fetch,
      }),
      "RECOGNIZE_UNAVAILABLE"
    );
    await expectCode(
      run({
        acquireCapture,
        fetch: (async () =>
          jsonResponse({
            match: { title: 1 },
            ok: true,
          })) as unknown as typeof fetch,
      }),
      "RECOGNIZE_UNAVAILABLE"
    );
  });
});

describe("rms", () => {
  test("is zero for silence and positive for sound", () => {
    expect(rms(new Float32Array(16))).toBe(0);
    expect(rms(new Float32Array())).toBe(0);
    expect(rms(Float32Array.of(0.5, -0.5))).toBeCloseTo(0.5);
  });
});
