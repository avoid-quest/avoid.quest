import { describe, expect, mock, test } from "bun:test";

import { installBrowser } from "./fake-media-browser";
import type { FakeAudioElement } from "./fake-media-browser";
import { MediaElementPlaybackSource } from "./media-element-playback-source.js";
import { toPlaybackInput } from "./playback-input.js";
import type { PlaybackInput } from "./playback-source.js";

test("native mute works when iOS ignores media volume writes", () => {
  const browser = installBrowser();
  const source = new MediaElementPlaybackSource(null, "single");
  const audio = browser.audio();
  Object.defineProperty(audio, "volume", {
    get: () => 1,
    set: () => {},
  });
  try {
    source.volume = 0;
    expect(audio.muted).toBe(true);
    expect(source.volume).toBe(0);
    source.volume = 0.5;
    expect(audio.muted).toBe(false);
  } finally {
    source.cleanup();
    browser.restore();
  }
});

test("says when a live station is back at 1x by itself", async () => {
  const browser = installBrowser();
  const onSpeed = mock((_speed: number) => undefined);
  const source = new MediaElementPlaybackSource(null, "deck", { onSpeed });
  const audio = browser.audio();
  const left = { seconds: 10 };
  Object.defineProperty(audio, "buffered", {
    get: () => ({
      end: () => audio.currentTime + left.seconds,
      length: 1,
      start: () => 0,
    }),
  });
  try {
    source.load({
      format: "progressive",
      live: true,
      src: "https://radio.example/live.mp3",
    });
    await Bun.sleep(0);
    const playing = source.play();
    audio.emit("canplay");
    await playing;
    source.setPlaybackRate(1.32);
    audio.currentTime = 5;
    audio.emit("timeupdate");
    expect(onSpeed).not.toHaveBeenCalled();
    left.seconds = 1;
    audio.emit("timeupdate");
    expect(onSpeed.mock.calls).toEqual([[1]]);
    // There is nothing to play faster with.
    source.setPlaybackRate(1.2);
    expect(onSpeed.mock.calls).toEqual([[1], [1]]);
    source.setPlaybackRate(0.9);
    expect(onSpeed).toHaveBeenCalledTimes(2);
  } finally {
    source.cleanup();
    browser.restore();
  }
});

type HlsErrorData = {
  details: string;
  fatal: boolean;
  response?: { code: number };
  type: string;
};

class MockFetchLoader {}

function installHlsMock(): {
  attachments: { mediaSource?: MediaSource }[];
  configs: Record<string, unknown>[];
  /** Refused, which hls.js reports before it gives up on it. */
  refuseSegment: () => void;
  loadSegment: () => void;
  loadedSources: string[];
} {
  const attachments: { mediaSource?: MediaSource }[] = [];
  const configs: Record<string, unknown>[] = [];
  const loadedSources: string[] = [];
  let errorHandlers: ((event: string, data: HlsErrorData) => void)[] = [];
  let playlistHandlers: (() => void)[] = [];
  let segmentHandlers: (() => void)[] = [];

  mock.module("hls.js", () => ({
    FetchLoader: MockFetchLoader,
    default: class MockHls {
      static readonly Events = {
        ERROR: "hlsError",
        BUFFER_APPENDED: "hlsBufferAppended",
        MANIFEST_PARSED: "hlsManifestParsed",
      };
      static readonly ErrorTypes = {
        MEDIA_ERROR: "mediaError",
        NETWORK_ERROR: "networkError",
      };

      static isSupported(): boolean {
        return true;
      }

      #media: FakeAudioElement | null = null;

      constructor(config: Record<string, unknown>) {
        configs.push(config);
        errorHandlers = [];
        playlistHandlers = [];
        segmentHandlers = [];
      }

      attachMedia(
        target:
          | HTMLMediaElement
          | { media: HTMLMediaElement; mediaSource?: MediaSource }
      ): void {
        attachments.push("media" in target ? target : {});
        this.#media = ("media" in target
          ? target.media
          : target) as unknown as FakeAudioElement;
      }

      destroy(): void {
        this.#media = null;
      }

      loadSource(url: string): void {
        loadedSources.push(url);
        queueMicrotask(() => {
          for (const handler of playlistHandlers) {
            handler();
          }
          this.#media?.emit("canplay");
        });
      }

      off(): void {
        // Listeners die with the instance in these tests.
      }

      on(
        event: string,
        handler: (event: string, data: HlsErrorData) => void
      ): void {
        if (event === MockHls.Events.ERROR) {
          errorHandlers.push(handler);
        } else if (event === MockHls.Events.MANIFEST_PARSED) {
          playlistHandlers.push(handler as () => void);
        } else if (event === MockHls.Events.BUFFER_APPENDED) {
          segmentHandlers.push(handler as () => void);
        }
      }

      recoverMediaError(): void {
        // Kit's own tests cover how it recovers.
      }

      startLoad(): void {
        // Kit's own tests cover how it recovers.
      }
    },
  }));

  return {
    attachments,
    configs,
    loadSegment: () => {
      for (const handler of segmentHandlers) {
        handler();
      }
    },
    refuseSegment: () => {
      for (const handler of errorHandlers) {
        handler("hlsError", {
          details: "fragLoadError",
          fatal: false,
          response: { code: 403 },
          type: "networkError",
        });
      }
    },
    loadedSources,
  };
}

type Heard = [string, ...unknown[]][];

/** A source, what its owner hears, and the element it plays on. */
function openSource(id = "sound"): {
  audio: FakeAudioElement;
  browser: ReturnType<typeof installBrowser>;
  close: () => void;
  heard: Heard;
  source: MediaElementPlaybackSource;
} {
  const browser = installBrowser();
  const heard: Heard = [];
  const source = new MediaElementPlaybackSource(null, id, {
    onBuffering: (isBuffering) => heard.push(["buffering", isBuffering]),
    onEnded: () => heard.push(["ended"]),
    onError: (error) => heard.push(["error", error.message]),
    onPaused: () => heard.push(["paused"]),
    onPlaying: () => heard.push(["playing"]),
  });
  return {
    audio: browser.audio(),
    browser,
    close: () => {
      source.cleanup();
      browser.restore();
    },
    heard,
    source,
  };
}

const LIVE = {
  format: "progressive",
  live: true,
  src: "https://radio.example/live.mp3",
} as const;
const TRACK = {
  format: "progressive",
  src: "https://media.example/track.mp3",
} as const;

async function startTrack(
  { audio, heard, source }: ReturnType<typeof openSource>,
  input: PlaybackInput = TRACK
): Promise<void> {
  source.load(input);
  const playing = source.play();
  audio.duration = input.live ? Number.POSITIVE_INFINITY : 180;
  audio.emit("loadeddata");
  audio.emit("playing");
  await playing;
  heard.length = 0;
}

describe("MediaElementPlaybackSource", () => {
  test("tells its owner how playback goes", async () => {
    const opened = openSource();
    const { audio, heard, source } = opened;
    try {
      expect(source.status).toBe("idle");
      expect(source.isActive).toBe(false);
      source.load(LIVE);
      const playing = source.play();
      expect(source.status).toBe("loading");
      expect(source.isActive).toBe(true);
      expect(source.duration).toBe(Number.POSITIVE_INFINITY);
      // Its owner waits for `play` until then.
      expect(heard).toEqual([]);
      audio.emit("loadeddata");
      audio.emit("playing");
      await playing;
      audio.emit("waiting");
      audio.emit("playing");
      source.pause();
      expect(heard).toEqual([
        ["playing"],
        ["buffering", true],
        ["playing"],
        ["paused"],
      ]);
      expect(source.status).toBe("paused");
      expect(source.isActive).toBe(true);
      heard.length = 0;
      source.stop();
      expect(heard).toEqual([["ended"]]);
      expect(audio.src).toBe("");
    } finally {
      opened.close();
    }
  });

  test("tells when a track is over", async () => {
    const opened = openSource();
    try {
      await startTrack(opened);
      opened.audio.paused = true;
      opened.audio.ended = true;
      opened.audio.emit("pause");
      opened.audio.emit("ended");
      expect(opened.heard).toEqual([["ended"]]);
      expect(opened.source.isActive).toBe(false);
    } finally {
      opened.close();
    }
  });

  test.each([
    [4, "Audio stream format is not supported"],
    [3, "Audio stream could not be decoded"],
  ])(
    "a track the browser can't play (%p) fails its start in Radio's words",
    async (code, message) => {
      const opened = openSource();
      const { audio, heard, source } = opened;
      try {
        source.load(TRACK);
        const playing = source.play();
        audio.error = { code } as MediaError;
        audio.emit("error");
        await expect(playing).rejects.toHaveProperty("message", message);
        expect(heard).toEqual([["error", message]]);
        expect(source.status).toBe("failed");
      } finally {
        opened.close();
      }
    }
  );

  test("a browser that wants a tap says so by its own name", async () => {
    const opened = openSource();
    const { audio, source } = opened;
    try {
      audio.play = () =>
        Promise.reject(new DOMException("tap first", "NotAllowedError"));
      source.load(TRACK);
      await expect(source.play()).rejects.toHaveProperty(
        "name",
        "NotAllowedError"
      );
    } finally {
      opened.close();
    }
  });

  test.each(["pause", "stop", "cleanup", "load"] as const)(
    "a start that %s comes before ends quietly",
    async (action) => {
      const opened = openSource();
      const { audio, heard, source } = opened;
      try {
        const pending = Promise.withResolvers<void>();
        audio.play = () => {
          audio.paused = false;
          return pending.promise;
        };
        source.load(TRACK);
        const playing = source.play();
        if (action === "load") {
          source.load(LIVE);
        } else {
          source[action]();
        }
        pending.reject(new DOMException("superseded", "AbortError"));
        expect(await playing).toBeUndefined();
        expect(audio.paused).toBe(true);
        expect(heard.filter(([name]) => name === "error")).toEqual([]);
      } finally {
        opened.close();
      }
    }
  );

  test("only a platform Radio trusts plays HLS without its validated fetch", async () => {
    const hls = installHlsMock();
    const opened = openSource();
    const { audio, browser, source } = opened;
    Object.defineProperty(navigator, "userAgent", {
      value: "AppleWebKit/605.1.15 Version/27.0 Safari/605.1.15",
    });
    try {
      audio.nativeHlsSupport = "maybe";
      const src = "https://radio.example/live.m3u8";
      source.load({ allowNativeHls: true, format: "hls", src });
      expect(audio.src).toBe(src);
      source.load({ format: "hls", src });
      await source.play();
      expect(hls.loadedSources).toEqual([src]);
      expect(hls.configs[0]).toMatchObject({
        liveSyncDurationCount: 4,
        loader: MockFetchLoader,
        maxBufferLength: 60,
      });
      expect(hls.configs[0]?.fetchSetup).toBeFunction();
    } finally {
      source.cleanup();
      browser.restore();
    }
  });

  test("plays SoundCloud MP3 HLS when Chromium advertises native HLS", async () => {
    const hls = installHlsMock();
    const opened = openSource();
    const { audio, source } = opened;
    Object.defineProperty(navigator, "userAgent", {
      value: "AppleWebKit/537.36 Chrome/151.0.0.0 Safari/537.36",
    });
    const url =
      "https://cf-hls-media.sndcdn.com/playlist/track.128.mp3/playlist.m3u8";
    audio.nativeHlsSupport = "maybe";
    try {
      source.load(
        toPlaybackInput({
          name: "Track",
          platformMetadata: {
            itemType: "track",
            platform: "soundcloud",
            url: "https://soundcloud.com/artist/track",
          },
          streamFormat: "hls",
          streamUrl: url,
        })
      );
      await source.play();
      expect(hls.loadedSources).toEqual([url]);
    } finally {
      opened.close();
    }
  });

  test("keeps its speed and key lock through a load", () => {
    const opened = openSource();
    const audio = opened.audio as FakeAudioElement & {
      webkitPreservesPitch?: boolean;
    };
    // Safari before 17 only reads this one.
    audio.webkitPreservesPitch = true;
    try {
      opened.source.setPlaybackRate(2);
      opened.source.setPreservesPitch(false);
      opened.source.load(TRACK);
      // A load resets the rate to the default one, so both move together.
      expect(audio.playbackRate).toBe(2);
      expect(audio.defaultPlaybackRate).toBe(2);
      expect(audio.preservesPitch).toBe(false);
      expect(audio.webkitPreservesPitch).toBe(false);
    } finally {
      opened.close();
    }
  });
});
