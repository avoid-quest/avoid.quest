import { afterEach, describe, expect, jest, mock, spyOn, test } from "bun:test";

import * as platformStreams from "@/lib/dj-platform-stream-port";
import type { PlatformStreamResolution } from "@/lib/dj-platform-stream-port";
import { PlatformUnreachableError } from "@/lib/platform-stream-refresh";

import { installBrowser } from "../playback/fake-media-browser";
import type { AudioState, PlaybackSource } from "../playback/index.js";
import { MediaElementPlaybackSource } from "../playback/media-element-playback-source";
import { FakeAudioContext } from "../routing/fake-audio-nodes";
import type { FakeAudioParam } from "../routing/fake-audio-nodes";
import type {
  AudioNodes,
  MainOutputConnect,
  SoundInstance,
  SoundOutputConnector,
} from "./audio-manager-types";
import {
  capturedStream,
  createDeviceCaptureHarness,
} from "./device-capture-test-harness";
import type { SoundRegistry } from "./sound-registry";

// Other test files replace this module with mock.module, which leaks across
// files in one `bun test` process. The query suffix loads a real instance.
const { AudioManager } = (await import(
  // oxlint-disable-next-line typescript/no-unnecessary-template-expression -- dynamic template prevents TypeScript from resolving Bun's cache-busting query suffix
  `./audio-manager.ts?${"unmocked"}`
)) as typeof import("./audio-manager");

type AudioManagerInstance = ReturnType<typeof AudioManager.getInstance>;

function getRegistry(manager: AudioManagerInstance): SoundRegistry {
  return (manager as unknown as { soundRegistry: SoundRegistry }).soundRegistry;
}

function createPendingSource(): PlaybackSource {
  return {
    cleanup: () => undefined,
    isActive: true,
    pause: () => undefined,
    play: () => new Promise<void>(() => undefined),
    stop: () => undefined,
  } as unknown as PlaybackSource;
}

function createMediaPlaybackHarness() {
  const capture = createDeviceCaptureHarness();
  const browser = installBrowser();
  const { manager, context } = capture;
  Object.assign(context, {
    createMediaElementSource: () => context.createGain(),
  });
  const internals = manager as unknown as {
    effects: { connectGraph: () => Promise<boolean> };
    output: {
      getMainMeterSource: () => unknown;
      replaceContext: () => Promise<void>;
    };
  };
  internals.output.getMainMeterSource = () => context.createGain();
  internals.output.replaceContext = async () => undefined;
  return {
    ...capture,
    browser,
    effects: internals.effects,
    restore() {
      browser.restore();
      capture.restore();
    },
  };
}

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 10; i += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: advance each deferred media lifecycle step in order
    await Promise.resolve();
  }
}

type GraphHarness = {
  connectMain: ReturnType<typeof mock<MainOutputConnect>>;
  connect: (soundId: string) => Promise<AudioNodes>;
};

/**
 * Swaps the manager's output routing, effects and meters for fakes, then
 * connects sounds through the real connectAudioGraph path.
 */
function createGraphHarness(manager: AudioManagerInstance): GraphHarness {
  const context = new FakeAudioContext();
  const connectMain = mock<MainOutputConnect>(() => () => undefined);
  const internals = manager as unknown as {
    connectAudioGraph: (instance: SoundInstance) => Promise<boolean>;
    effects: { connectGraph: () => Promise<boolean> };
    meters: { setSoundSource: () => Promise<void> };
    output: { cleanup: () => void; connectMain: MainOutputConnect };
  };
  internals.output = { cleanup: () => undefined, connectMain };
  internals.effects.connectGraph = async () => true;
  internals.meters.setSoundSource = async () => undefined;

  return {
    async connect(soundId) {
      const instance = getRegistry(manager).get(soundId);
      if (!instance) {
        throw new Error(`sound ${soundId} was not created`);
      }
      const nodes = {
        filter: context.createGain(),
        gain: context.createGain(),
        pan: context.createGain(),
        preFaderSend: context.createGain(),
      } as unknown as AudioNodes;
      instance.nodes = nodes;
      instance.playbackSource = {
        ...createPendingSource(),
        output: context.createGain(),
      } as unknown as PlaybackSource;
      expect(await internals.connectAudioGraph(instance)).toBe(true);
      return nodes;
    },
    connectMain,
  };
}

const station = {
  id: "station",
  name: "Station",
  streamUrl: "https://radio.example/station.mp3",
};
const providerTrack = {
  ...station,
  platformMetadata: {
    itemType: "track" as const,
    platform: "soundcloud" as const,
    url: "https://soundcloud.com/artist/track",
  },
};

afterEach(() => {
  AudioManager.resetInstance();
  jest.useRealTimers();
});

describe("AudioManager", () => {
  // RADIO-22: single-mode playSound must go through toPlaybackInput so a
  // persisted RadioJar mount (including query variants) never reaches media.
  test("single-mode playSound remounts a persisted Radio Alhara RadioJar URL", async () => {
    const harness = createMediaPlaybackHarness();
    try {
      const { manager, browser, effects } = harness;
      effects.connectGraph = mock(async () => true);
      const soundId = manager.createSound(
        {
          name: "Radio Alhara",
          streamUrl: "https://n03.radiojar.com/78cxy6wkxtzuv?source=radio",
        },
        "single:alhara",
        "native",
        "station"
      );
      const starting = manager.playSound(soundId);
      await flushMicrotasks();
      expect(browser.audio().loadSources).toEqual([
        "https://stream.radioalhara.net/ra",
      ]);
      browser.audio().emit("canplay");
      await starting;
    } finally {
      harness.restore();
    }
  });

  test.each([
    [Number.POSITIVE_INFINITY, 1],
    [120, 1],
    [120, 2],
  ])(
    "a live stream reloads after duration %s and transient media error %s",
    async (duration, code) => {
      jest.useFakeTimers();
      const harness = createMediaPlaybackHarness();
      try {
        const { manager, browser } = harness;
        const soundId = manager.createSound(
          station,
          "single:station",
          "native"
        );
        const states: AudioState[] = [];
        manager.subscribe(soundId, (state) => states.push(state));
        const starting = manager.playSound(soundId);
        await flushMicrotasks();
        const audio = browser.audio();
        audio.emit("canplay");
        await starting;
        audio.emit("playing");
        audio.duration = duration;
        audio.error = { code } as MediaError;
        audio.emit("error");
        const playCount = audio.playPositions.length;

        // Some browsers play on what is left, and this one stands still.
        for (let turn = 0; turn < 6; turn += 1) {
          jest.advanceTimersByTime(500);
          await flushMicrotasks();
        }
        expect(states.at(-1)).toMatchObject({ error: null, isBuffering: true });
        expect(audio.loadSources).toEqual([
          station.streamUrl,
          station.streamUrl,
        ]);
        audio.error = null;
        audio.emit("canplay");
        await flushMicrotasks();
        expect(audio.playPositions).toHaveLength(playCount + 1);
        expect(audio.paused).toBe(false);
        audio.emit("playing");
        expect(states.at(-1)).toMatchObject({
          error: null,
          isBuffering: false,
          isPlaying: true,
        });
      } finally {
        harness.restore();
      }
    }
  );

  test.each(["before reconnect", "while reconnecting"])(
    "pausing %s cancels live recovery and ignores late playback events",
    async (phase) => {
      jest.useFakeTimers();
      const harness = createMediaPlaybackHarness();
      try {
        const { manager, browser } = harness;
        const soundId = manager.createSound(
          station,
          "single:station",
          "native"
        );
        const states: AudioState[] = [];
        manager.subscribe(soundId, (state) => states.push(state));
        const starting = manager.playSound(soundId);
        await flushMicrotasks();
        const audio = browser.audio();
        audio.emit("canplay");
        await starting;
        audio.emit("playing");
        audio.duration = 120;
        audio.error = { code: MediaError.MEDIA_ERR_ABORTED } as MediaError;
        audio.emit("error");
        if (phase === "while reconnecting") {
          jest.advanceTimersByTime(6000);
          jest.advanceTimersByTime(0);
          await flushMicrotasks();
          expect(audio.loadSources).toEqual([
            station.streamUrl,
            station.streamUrl,
          ]);
        }

        manager.pauseSound(soundId);
        const playCount = audio.playPositions.length;
        audio.emit("abort");
        audio.error = null;
        audio.emit("canplay");
        audio.emit("playing");
        jest.advanceTimersByTime(60_000);
        await flushMicrotasks();

        expect(audio.loadSources).toHaveLength(
          phase === "while reconnecting" ? 2 : 1
        );
        expect(audio.playPositions).toHaveLength(playCount);
        expect(audio.paused).toBe(true);
        expect(states.some((state) => state.error)).toBe(false);
        expect(states.at(-1)).toMatchObject({
          isBuffering: false,
          isLoading: false,
          isPlaying: false,
        });
      } finally {
        harness.restore();
      }
    }
  );

  test.each([
    [2, "after 20 seconds of trying"],
    [3, "at once"],
  ])(
    "a live station's initial media error %s fails its start %s",
    async (code, when) => {
      jest.useFakeTimers();
      const harness = createMediaPlaybackHarness();
      try {
        const { manager, browser } = harness;
        const soundId = manager.createSound(
          station,
          "single:station",
          "native"
        );
        const states: AudioState[] = [];
        manager.subscribe(soundId, (state) => states.push(state));
        const starting = manager
          .playSound(soundId)
          .catch((error: unknown) => error);
        await flushMicrotasks();
        const audio = browser.audio();
        audio.duration = 120;
        audio.error = { code } as MediaError;
        audio.emit("error");
        if (when !== "at once") {
          await flushMicrotasks();
          expect(states.at(-1)).toMatchObject({ error: null, isLoading: true });
          jest.advanceTimersByTime(20_000);
        }

        expect(await starting).toBeInstanceOf(Error);
        expect(
          states.some(
            (state) =>
              state.error?.duringStart &&
              state.error.code === "STREAM_FETCH_FAILED"
          )
        ).toBe(true);
        const { length } = audio.loadSources;
        jest.advanceTimersByTime(60_000);
        await flushMicrotasks();
        expect(audio.loadSources).toHaveLength(length);
        expect(audio.paused).toBe(true);
        expect(states.at(-1)).toMatchObject({
          isBuffering: false,
          isLoading: false,
          isPlaying: false,
        });
      } finally {
        harness.restore();
      }
    }
  );

  test("fresh playback awaits the effects graph even when media playback is ready", async () => {
    const harness = createMediaPlaybackHarness();
    const graph = Promise.withResolvers<boolean>();
    try {
      const { manager, browser, effects } = harness;
      effects.connectGraph = () => graph.promise;
      const soundId = manager.createSound(station, "node:n:video");
      let settled = false;
      const playing = manager.playSound(soundId).then(() => {
        settled = true;
      });
      await flushMicrotasks();
      browser.audio().emit("canplay");
      await flushMicrotasks();
      expect(browser.audio().paused).toBe(false);
      expect(settled).toBe(false);
      graph.resolve(true);
      await playing;
      expect(settled).toBe(true);
    } finally {
      harness.restore();
    }
  });

  // RADIO-1Z: Node mode loads through AudioManager.playSound → toPlaybackInput.
  // Persisted RadioJar Alhara URLs must remount before readiness, or Chrome
  // reports MEDIA_ERR_SRC_NOT_SUPPORTED and the lane maps it to PLAY_ERROR.
  test("Node playSound remounts a persisted Radio Alhara RadioJar URL", async () => {
    const harness = createMediaPlaybackHarness();
    try {
      const { manager, browser, effects } = harness;
      effects.connectGraph = mock(async () => true);
      const soundId = manager.createSound(
        {
          name: "Radio Alhara",
          streamUrl: "https://n03.radiojar.com/78cxy6wkxtzuv",
        },
        "node:n:alhara",
        "native",
        "station"
      );
      const starting = manager.playSound(soundId);
      await flushMicrotasks();
      expect(browser.audio().loadSources).toEqual([
        "https://stream.radioalhara.net/ra",
      ]);
      browser.audio().emit("canplay");
      await starting;
    } finally {
      harness.restore();
    }
  });

  test("unsupported Safari live radio leaves the Node sound stopped", async () => {
    const harness = createMediaPlaybackHarness();
    try {
      Object.defineProperty(navigator, "userAgent", {
        value:
          "Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Version/27.0 Safari/605.1.15",
      });
      const { manager, effects } = harness;
      effects.connectGraph = mock(async () => true);
      const soundId = manager.createSound(station, "node:n:radio");
      const states: AudioState[] = [];
      manager.subscribe(soundId, (state) => states.push(state));
      await expect(manager.playSound(soundId)).rejects.toMatchObject({
        code: "UNSUPPORTED_RADIO_GRAPH",
        expected: true,
      });
      expect(getRegistry(manager).get(soundId)?.playbackSource).toBeNull();
      expect(effects.connectGraph).not.toHaveBeenCalled();
      expect(states.at(-1)).toMatchObject({
        isBuffering: false,
        isLoading: false,
        isPlaying: false,
      });
    } finally {
      harness.restore();
    }
  });

  test("a fresh source's graph-start failure cleans up without advancing the playlist", async () => {
    const harness = createMediaPlaybackHarness();
    try {
      const { manager, effects, browser } = harness;
      const failure = new Error("Graph setup failed");
      effects.connectGraph = mock(() => Promise.reject(failure));
      const soundId = manager.createSound(station, "node:n:video");
      const states: AudioState[] = [];
      manager.subscribe(soundId, (state) => states.push(state));

      await expect(manager.playSound(soundId)).rejects.toBe(failure);

      expect(effects.connectGraph).toHaveBeenCalledTimes(1);
      expect(harness.connectMain).toHaveBeenCalledTimes(1);
      expect(getRegistry(manager).get(soundId)?.playbackSource).toBeNull();
      expect(browser.audio().paused).toBe(true);
      expect(browser.audio().src).toBe("");
      expect(states.some((state) => state.hasEnded)).toBe(false);
      expect(states.at(-1)).toMatchObject({
        isBuffering: false,
        isLoading: false,
        isPlaying: false,
      });
    } finally {
      harness.restore();
    }
  });

  test("an older rejected start cannot clean up a replacement on the same sound", async () => {
    const harness = createMediaPlaybackHarness();
    const graph = Promise.withResolvers<boolean>();
    try {
      const { manager, browser, effects } = harness;
      effects.connectGraph = mock(() =>
        Promise.resolve(true)
      ).mockImplementationOnce(() => graph.promise);
      const soundId = manager.createSound(station, "node:n:video");
      const older = manager.playSound(soundId).catch((error: unknown) => error);
      await flushMicrotasks();
      browser.audio().emit("waiting");

      manager.stopSound(soundId);
      expect(getRegistry(manager).get(soundId)?.buffering).toBe(false);
      const newer = manager.playSound(soundId).catch((error: unknown) => error);
      const replacement = getRegistry(manager).get(soundId)?.playbackSource;
      const audio = browser.audio();
      await flushMicrotasks();
      audio.emit("canplay");
      graph.resolve(true);
      await older;

      expect(await newer).toBeUndefined();
      expect(getRegistry(manager).get(soundId)?.playbackSource).toBe(
        replacement
      );
      expect(audio.paused).toBe(false);
      expect(audio.src).toBe(station.streamUrl);
    } finally {
      graph.resolve(true);
      harness.restore();
    }
  });

  test.each(["audio-graph", "native"] as const)(
    "a paused %s start ignores a queued media abort and stays paused when ready",
    async (mode) => {
      const harness = createMediaPlaybackHarness();
      try {
        const { manager, browser } = harness;
        const soundId = manager.createSound(station, "node:n:video", mode);
        const states: AudioState[] = [];
        manager.subscribe(soundId, (state) => states.push(state));
        const starting = manager
          .playSound(soundId)
          .catch((error: unknown) => error);
        await flushMicrotasks();
        manager.pauseSound(soundId);
        const stateCount = states.length;
        browser.audio().emit("abort");
        browser.audio().emit("canplay");
        expect(await starting).toBeUndefined();
        expect(browser.audio().paused).toBe(true);

        expect(states.slice(stateCount).some((state) => state.error)).toBe(
          false
        );
        expect(states.at(-1)).toMatchObject({
          error: null,
          isLoading: false,
          isPlaying: false,
        });
      } finally {
        harness.restore();
      }
    }
  );

  // RADIO-23: single-mode external stream replacement. load() queues an abort
  // for the previous resource; treating that media event as failure reported
  // AbortError "Load aborted" as PLAY_ERROR while the replacement was current.
  test("Play after a cancelled start asks the station anew", async () => {
    const harness = createMediaPlaybackHarness();
    try {
      const { manager, browser } = harness;
      const soundId = manager.createSound(station, "single:station", "native");
      const hanging = manager.playSound(soundId).catch(() => undefined);
      await flushMicrotasks();
      expect(browser.audio().loadSources).toHaveLength(1);
      manager.pauseSound(soundId);
      await hanging;

      // The first request may never answer, so waiting for it would be silence.
      const again = manager.playSound(soundId);
      await flushMicrotasks();
      const audio = browser.audio(1);
      expect(audio.loadSources).toEqual([station.streamUrl]);
      audio.emit("canplay");
      audio.emit("playing");
      await again;
    } finally {
      harness.restore();
    }
  });

  test("an active graph source's play rejection stops it and clears loading", async () => {
    const capture = createDeviceCaptureHarness();
    try {
      const { manager, context } = capture;
      const internals = manager as unknown as {
        ensurePlaybackSetup: () => Promise<void>;
        output: {
          getMainMeterSource: () => unknown;
          replaceContext: () => Promise<void>;
        };
      };
      internals.ensurePlaybackSetup = async () => undefined;
      internals.output.getMainMeterSource = () => context.createGain();
      internals.output.replaceContext = async () => undefined;
      const soundId = manager.createSound(station, "node:n:video");
      const instance = getRegistry(manager).get(soundId);
      if (!instance) {
        throw new Error("sound was not created");
      }
      const failure = new DOMException("Playback failed", "NotSupportedError");
      const pause = mock(() => undefined);
      instance.playbackSource = {
        ...createPendingSource(),
        pause,
        play: () => Promise.reject(failure),
      } as PlaybackSource;
      const states: AudioState[] = [];
      manager.subscribe(soundId, (state) => states.push(state));

      await expect(manager.playSound(soundId)).rejects.toBe(failure);

      expect(pause).toHaveBeenCalledTimes(1);
      expect(instance.loading).toBe(false);
      expect(instance.playing).toBe(false);
      expect(states.at(-1)).toMatchObject({
        isBuffering: false,
        isLoading: false,
        isPlaying: false,
      });
    } finally {
      capture.restore();
    }
  });

  test.each(["stopSound", "cleanupSound", "cleanup"] as const)(
    "%s cancels pending capture before callbacks or graph connection",
    async (cancel) => {
      const capture = createDeviceCaptureHarness();
      try {
        const { manager } = capture;
        const soundId = manager.createSound(station, "node:n:mic");
        const states: AudioState[] = [];
        manager.subscribe(soundId, (state) => states.push(state));
        const start = manager.playDeviceSound(soundId, "usb-mic");
        const request = await capture.request();

        manager[cancel](soundId);
        const stateCount = states.length;
        const { stream, tracks } = capturedStream();
        request.resolve(stream);
        await start;

        expect(tracks.every((track) => track.readyState === "ended")).toBe(
          true
        );
        expect(states).toHaveLength(stateCount);
        expect(states.at(-1)).toMatchObject({
          isLoading: false,
          isPlaying: false,
        });
        expect(capture.context.createMediaStreamSource).not.toHaveBeenCalled();
        expect(capture.connectMain).not.toHaveBeenCalled();
        expect(manager.getDeviceSource(soundId)?.isActive ?? false).toBe(false);
      } finally {
        capture.restore();
      }
    }
  );

  test("a capture whose graph cannot connect fails instead of reading as live", async () => {
    const capture = createDeviceCaptureHarness();
    try {
      const { manager } = capture;
      const soundId = manager.createSound(station, "node:n:tab");
      const states: AudioState[] = [];
      manager.subscribe(soundId, (state) => states.push(state));
      (
        manager as unknown as {
          connectAudioGraph: () => Promise<boolean>;
        }
      ).connectAudioGraph = async () => false;
      const { stream, tracks } = capturedStream("display");

      await expect(
        manager.playDeviceSound(soundId, "display", { stream })
      ).rejects.toThrow("could not connect to the mixer");

      expect(tracks.every((track) => track.readyState === "ended")).toBe(true);
      expect(manager.getDeviceSource(soundId)?.isActive ?? false).toBe(false);
      expect(states.at(-1)).toMatchObject({ isPlaying: false });
    } finally {
      capture.restore();
    }
  });

  test.each(["stopSound", "cleanupSound"] as const)(
    "%s cancels capture while audio initialization is pending",
    async (cancel) => {
      const capture = createDeviceCaptureHarness();
      try {
        const { manager } = capture;
        const pending = Promise.withResolvers<void>();
        manager.init = () => pending.promise;
        const soundId = manager.createSound(station, "node:n:mic");
        const start = manager.playDeviceSound(soundId, "usb-mic");

        manager[cancel](soundId);
        pending.resolve();
        await start;

        expect(capture.requests).toHaveLength(0);
        expect(manager.getDeviceSource(soundId)).toBeNull();
        expect(capture.connectMain).not.toHaveBeenCalled();
      } finally {
        capture.restore();
      }
    }
  );

  test.each(["resolve", "reject"] as const)(
    "a superseded capture's late %s leaves its replacement playing",
    async (settle) => {
      const capture = createDeviceCaptureHarness();
      try {
        const { manager } = capture;
        const soundId = manager.createSound(station, "dj:deck-a");
        const states: AudioState[] = [];
        manager.subscribe(soundId, (state) => states.push(state));
        const oldStart = manager.playDeviceSound(soundId, "old-mic");
        const oldRequest = await capture.request();
        const newStart = manager.playDeviceSound(soundId, "new-mic");
        const newRequest = await capture.request(1);
        const current = capturedStream("new-mic");
        newRequest.resolve(current.stream);
        await newStart;
        const stateCount = states.length;

        const old = capturedStream("old-mic");
        if (settle === "resolve") {
          oldRequest.resolve(old.stream);
        } else {
          oldRequest.reject(new DOMException("denied", "NotAllowedError"));
        }
        await oldStart;

        if (settle === "resolve") {
          expect(
            old.tracks.every((track) => track.readyState === "ended")
          ).toBe(true);
        }
        expect(
          current.tracks.every((track) => track.readyState === "live")
        ).toBe(true);
        expect(manager.getDeviceSource(soundId)?.currentDeviceId).toBe(
          "new-mic"
        );
        expect(manager.getDeviceSource(soundId)?.isActive).toBe(true);
        expect(states).toHaveLength(stateCount);
        expect(states.at(-1)).toMatchObject({ error: null, isPlaying: true });
        expect(capture.connectMain).toHaveBeenCalledTimes(1);
        expect(capture.context.createMediaStreamSource).toHaveBeenCalledTimes(
          1
        );
      } finally {
        capture.restore();
      }
    }
  );

  test("a stopped audio input stays muted through volume changes until it goes live", async () => {
    const capture = createDeviceCaptureHarness();
    try {
      const { manager } = capture;
      const soundId = manager.createSound(station, "node:n:mic");
      const start = manager.playDeviceSound(soundId, "usb-mic");
      (await capture.request()).resolve(capturedStream().stream);
      await start;
      const gain = getRegistry(manager).get(soundId)?.nodes?.gain
        .gain as unknown as FakeAudioParam;
      const lastGain = () => {
        const event = gain.events
          .filter((candidate) => candidate.type !== "cancel")
          .at(-1);
        return event && "value" in event ? event.value : null;
      };
      expect(lastGain()).toBe(1);
      manager.pauseSound(soundId);
      expect(lastGain()).toBe(0.0001);

      manager.setGlobalVolume(0.5);
      expect(lastGain()).toBe(0.0001);
      manager.setVolume(soundId, 0.8);
      expect(lastGain()).toBe(0.0001);
      manager.muteSound(soundId);
      manager.unmuteSound(soundId);
      expect(lastGain()).toBe(0.0001);
      expect(manager.getSoundVolume(soundId)).toBe(0.8);

      await manager.playSound(soundId, 0.8);
      expect(lastGain()).toBe(0.4);
      manager.setGlobalVolume(1);
      expect(lastGain()).toBe(0.8);
    } finally {
      capture.restore();
    }
  });

  test("pausing a sound that is still connecting settles its loading state", async () => {
    const manager = AudioManager.getInstance();
    const soundId = manager.createSound(
      {
        id: "station",
        name: "Station",
        streamUrl: "https://radio.example/station.mp3",
      },
      "single:single-a",
      "native"
    );
    const instance = getRegistry(manager).get(soundId);
    if (!instance) {
      throw new Error("sound was not created");
    }
    instance.playbackSource = createPendingSource();
    const states: AudioState[] = [];
    manager.subscribe(soundId, (state) => {
      states.push(state);
    });

    manager.playSound(soundId, 0.8).catch(() => undefined);
    await Promise.resolve();
    expect(states.at(-1)).toMatchObject({ isLoading: true, isPlaying: true });

    manager.pauseSound(soundId);

    expect(states.at(-1)).toMatchObject({ isLoading: false, isPlaying: false });
    expect(instance.loading).toBe(false);
  });

  test("without a connector, Single and DJ sounds connect to the main bus", async () => {
    const manager = AudioManager.getInstance();
    const graph = createGraphHarness(manager);
    const connector = mock<SoundOutputConnector>(() => () => undefined);
    manager.setSoundOutputConnector("node:n:station", connector);
    manager.createSound(station, "single:single-a");
    manager.createSound(station, "dj:deck-a");

    const single = await graph.connect("single:single-a");
    const dj = await graph.connect("dj:deck-a");

    expect(graph.connectMain.mock.calls).toEqual([
      [single.gain, false],
      [dj.gain, false],
    ]);
    expect(connector).not.toHaveBeenCalled();
  });

  test("with a connector, the lane's fader connects through it once", async () => {
    const manager = AudioManager.getInstance();
    const graph = createGraphHarness(manager);
    const disconnect = mock(() => undefined);
    const connector = mock<SoundOutputConnector>(() => disconnect);
    manager.setSoundOutputConnector("node:n:station", connector);
    manager.createSound(station, "node:n:station");

    const nodes = await graph.connect("node:n:station");

    expect(connector).toHaveBeenCalledTimes(1);
    const [source, realtime, connectMain] = connector.mock.calls[0] ?? [];
    expect(source).toBe(nodes.gain);
    expect(realtime).toBe(false);
    expect(graph.connectMain).not.toHaveBeenCalled();

    // The connector reaches the same main bus.
    const laneOut = nodes.preFaderSend;
    connectMain?.(laneOut, false);
    expect(graph.connectMain).toHaveBeenCalledWith(laneOut, false);

    manager.cleanupSound("node:n:station");
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  test("clearing the connector restores the main bus on the next connect", async () => {
    const manager = AudioManager.getInstance();
    const graph = createGraphHarness(manager);
    const connector = mock<SoundOutputConnector>(() => () => undefined);
    manager.setSoundOutputConnector("node:n:station", connector);
    manager.setSoundOutputConnector("node:n:station", null);
    manager.createSound(station, "node:n:station");

    const nodes = await graph.connect("node:n:station");

    expect(connector).not.toHaveBeenCalled();
    expect(graph.connectMain).toHaveBeenCalledWith(nodes.gain, false);
  });
});

describe("a platform track whose address expires", () => {
  const FRESH = "https://media.example/fresh.mp3";
  /** What the platform answers, for as long as `check` runs. */
  async function withPlatform(
    answer: () => Promise<PlatformStreamResolution | null>,
    check: (
      harness: ReturnType<typeof createMediaPlaybackHarness>,
      resolve: ReturnType<typeof spyOn>
    ) => Promise<void>
  ): Promise<void> {
    jest.useFakeTimers();
    const harness = createMediaPlaybackHarness();
    const resolve = spyOn(
      platformStreams,
      "resolveDjPlatformStreamUrl"
    ).mockImplementation(answer);
    try {
      await check(harness, resolve);
    } finally {
      resolve.mockRestore();
      harness.restore();
      jest.useRealTimers();
    }
  }
  const fresh = async (): Promise<PlatformStreamResolution> => ({
    streamFormat: "progressive",
    streamUrl: FRESH,
  });
  const failWith = (
    audio: ReturnType<
      ReturnType<typeof createMediaPlaybackHarness>["browser"]["audio"]
    >,
    code: number
  ): void => {
    audio.readyState = 0;
    audio.error = { code } as MediaError;
    audio.emit("error");
  };
  const later = async (): Promise<void> => {
    for (let turn = 0; turn < 6; turn += 1) {
      jest.advanceTimersByTime(500);
      await flushMicrotasks();
    }
  };

  test("goes on at its second from a fresh one", async () => {
    await withPlatform(fresh, async ({ browser, manager }, resolve) => {
      const soundId = manager.createSound(providerTrack, "track", "native");
      const states: AudioState[] = [];
      manager.subscribe(soundId, (state) => states.push(state));
      const starting = manager.playSound(soundId);
      await flushMicrotasks();
      const audio = browser.audio();
      audio.duration = 120;
      audio.emit("canplay");
      await starting;
      audio.emit("playing");
      audio.currentTime = 42;
      audio.emit("timeupdate");
      // The old one once more first: it may only have been the network.
      failWith(audio, 2);
      await later();
      expect(resolve).not.toHaveBeenCalled();
      expect(audio.loadSources.at(-1)).toBe(providerTrack.streamUrl);
      failWith(audio, 4);
      await later();
      expect(resolve).toHaveBeenCalledTimes(1);
      expect(audio.src).toBe(FRESH);
      expect(states.at(-1)).toMatchObject({ error: null, isBuffering: true });
      audio.readyState = HTMLMediaElement.HAVE_METADATA;
      audio.emit("loadedmetadata");
      expect(audio.currentTime).toBe(42);
      audio.readyState = 4;
      audio.emit("playing");
      expect(states.at(-1)).toMatchObject({ error: null, isPlaying: true });
      // The next start begins with the address that works.
      expect(manager.getSoundRadio(soundId)?.streamUrl).toBe(FRESH);
    });
  });

  test("a track that waits is open before Play, and opened once", async () => {
    await withPlatform(fresh, async ({ browser, effects, manager }) => {
      const connectGraph = mock(async () => true);
      effects.connectGraph = connectGraph;
      const soundId = manager.createSound(providerTrack, "track");
      const states: AudioState[] = [];
      manager.subscribe(soundId, (state) => states.push(state));
      const heard = states.length;
      manager.prepareSound(soundId);
      const audio = browser.audio();
      manager.prepareSound(soundId);
      expect(browser.audio()).toBe(audio);
      await flushMicrotasks();
      expect(audio.loadSources).toEqual([providerTrack.streamUrl]);
      audio.emit("canplay");
      expect(states).toHaveLength(heard);
      expect(connectGraph).not.toHaveBeenCalled();
      const play = async () => {
        const starting = manager.playSound(soundId);
        await flushMicrotasks();
        await starting;
        audio.emit("playing");
      };
      await play();
      expect(states.at(-1)).toMatchObject({
        error: null,
        isLoading: false,
        isPlaying: true,
      });
      expect(audio.loadSources).toEqual([providerTrack.streamUrl]);
      expect(connectGraph).toHaveBeenCalledTimes(1);
      // From here on it is a sound like any other.
      manager.pauseSound(soundId);
      expect(states.at(-1)).toMatchObject({ isPlaying: false });
      await play();
      expect(connectGraph).toHaveBeenCalledTimes(1);
    });
  });

  test("a track that doesn't open ahead says nothing, and Play tries anew", async () => {
    await withPlatform(fresh, async ({ browser, effects, manager }) => {
      effects.connectGraph = async () => true;
      const soundId = manager.createSound(providerTrack, "track");
      const states: AudioState[] = [];
      manager.subscribe(soundId, (state) => states.push(state));
      const heard = states.length;
      manager.prepareSound(soundId);
      await flushMicrotasks();
      const first = browser.audio();
      for (let turn = 0; turn < 4; turn += 1) {
        failWith(first, 4);
        // biome-ignore lint/performance/noAwaitInLoops: one failure after the other, until it gives up
        await later();
      }
      expect(states).toHaveLength(heard);
      const starting = manager.playSound(soundId);
      await flushMicrotasks();
      const second = browser.audio();
      expect(second).not.toBe(first);
      second.emit("canplay");
      await starting;
      second.emit("playing");
      expect(states.at(-1)).toMatchObject({ error: null, isPlaying: true });
    });
  });

  test.each([
    ["for a moment is waited for", 5000, 1],
    ["for long is opened anew by Play", 7000, 2],
  ])("a stream that has been opening %s", async (_what, ms, opened) => {
    await withPlatform(fresh, async ({ browser, effects, manager }) => {
      effects.connectGraph = async () => true;
      const soundId = manager.createSound(providerTrack, "track");
      manager.prepareSound(soundId);
      await flushMicrotasks();
      const first = browser.audio();
      Object.defineProperty(first, "networkState", { value: 2 });
      jest.advanceTimersByTime(ms);
      const starting = manager.playSound(soundId);
      await flushMicrotasks();
      expect(browser.audio() === first).toBe(opened === 1);
      browser.audio().emit("canplay");
      await starting;
    });
  });

  test.each([
    ["not opened", false, 0],
    ["open", true, 120],
    ["still opening", true, Number.NaN],
  ])(
    "a track that waits, %s, starts where the listener put it",
    async (_state, isPrepared, duration) => {
      await withPlatform(fresh, async ({ browser, effects, manager }) => {
        effects.connectGraph = async () => true;
        const soundId = manager.createSound(providerTrack, "track");
        if (isPrepared) {
          manager.prepareSound(soundId);
          await flushMicrotasks();
          browser.audio().duration = duration;
          browser.audio().emit("canplay");
        }
        manager.seekSound(soundId, 60);
        manager.seekSound(soundId, 0);
        expect(manager.getTrackProgress(soundId)?.position).toBe(0);
        manager.seekSound(soundId, 42);
        expect(manager.getTrackProgress(soundId)?.position).toBe(42);
        const starting = manager.playSound(soundId);
        await flushMicrotasks();
        const audio = browser.audio();
        audio.duration = 120;
        audio.readyState = HTMLMediaElement.HAVE_METADATA;
        audio.emit("loadedmetadata");
        audio.emit("canplay");
        await starting;
        audio.emit("playing");
        expect(audio.currentTime).toBe(42);
        audio.currentTime = 43;
        expect(manager.getTrackProgress(soundId)?.position).toBe(43);
        // From here on Play goes on where it stopped.
        manager.pauseSound(soundId);
        const resuming = manager.playSound(soundId);
        await flushMicrotasks();
        await resuming;
        expect(audio.currentTime).toBe(43);
      });
    }
  );

  test("a station isn't opened ahead, as it joins live", async () => {
    await withPlatform(fresh, async ({ browser, manager }) => {
      manager.prepareSound(manager.createSound(station, "station"));
      // Nobody knows what a pasted address is.
      manager.prepareSound(
        manager.createSound(
          {
            ...station,
            platformMetadata: {
              displayName: "station.mp3",
              duration: 0,
              fileName: "station.mp3",
              fileSize: 0,
              isLocal: false,
              itemType: "track",
              mimeType: "audio/mpeg",
              platform: "static-audio",
              streamUrl: station.streamUrl,
              url: station.streamUrl,
            },
          },
          "pasted"
        )
      );
      manager.prepareSound(
        manager.createSound(providerTrack, "native", "native")
      );
      manager.prepareSound("unknown");
      await flushMicrotasks();
      expect(() => browser.audio()).toThrow();
    });
  });

  test("asks for the same track of an album after it was started anew", async () => {
    await withPlatform(fresh, async ({ browser, manager }, resolve) => {
      const second = {
        ...providerTrack,
        platformMetadata: {
          itemType: "playlist" as const,
          platform: "soundcloud" as const,
          tracks: [
            { name: "First", streamUrl: "https://media.example/first.mp3" },
            { name: "Second", streamUrl: providerTrack.streamUrl },
          ],
          url: "https://soundcloud.com/artist/sets/album",
        },
      };
      const soundId = manager.createSound(second, "track", "native");
      const expire = async (): Promise<void> => {
        const starting = manager.playSound(soundId);
        await flushMicrotasks();
        const audio = browser.audio();
        failWith(audio, 4);
        await later();
        audio.emit("canplay");
        await starting;
        audio.emit("playing");
        audio.ended = true;
        audio.emit("ended");
      };
      await expire();
      await expire();
      expect(resolve).toHaveBeenCalledTimes(2);
      expect(resolve.mock.lastCall?.[0]).toMatchObject({
        radio: { streamUrl: providerTrack.streamUrl },
      });
    });
  });

  test("starts from a fresh one when it had expired before", async () => {
    await withPlatform(fresh, async ({ browser, manager }) => {
      const soundId = manager.createSound(providerTrack, "track", "native");
      const states: AudioState[] = [];
      manager.subscribe(soundId, (state) => states.push(state));
      const starting = manager.playSound(soundId);
      await flushMicrotasks();
      const audio = browser.audio();
      failWith(audio, 4);
      await later();
      expect(audio.src).toBe(FRESH);
      audio.emit("canplay");
      await starting;
      expect(states.filter(({ error }) => error)).toEqual([]);
    });
  });

  test.each([
    ["has none", async () => null],
    ["can't be asked", () => Promise.reject(new Error("no provider"))],
    [
      "gives one that isn't allowed",
      async () => ({
        streamFormat: "progressive" as const,
        streamUrl: "ftp://media.example/a.mp3",
      }),
    ],
  ])("says so in the platform's words when that %s", async (_why, answer) => {
    await withPlatform(answer, async ({ browser, manager }) => {
      const soundId = manager.createSound(providerTrack, "track", "native");
      const states: AudioState[] = [];
      manager.subscribe(soundId, (state) => states.push(state));
      const starting = manager
        .playSound(soundId)
        .catch((error: unknown) => error);
      await flushMicrotasks();
      failWith(browser.audio(), 4);
      await later();
      const message = "SoundCloud doesn't give it out any more. Load it again.";
      // At once: asking the same address again is no use.
      expect(await starting).toMatchObject({ message });
      expect(states.findLast(({ error }) => error)?.error).toMatchObject({
        code: "STREAM_FETCH_FAILED",
        message,
      });
    });
  });

  test("goes on where it stopped once the listener plays it again", async () => {
    let answer: typeof fresh | (() => Promise<null>) = async () => null;
    await withPlatform(
      () => answer(),
      async ({ browser, manager }) => {
        const soundId = manager.createSound(providerTrack, "track", "native");
        const states: AudioState[] = [];
        manager.subscribe(soundId, (state) => states.push(state));
        const starting = manager.playSound(soundId);
        await flushMicrotasks();
        const audio = browser.audio();
        audio.duration = 120;
        audio.emit("canplay");
        await starting;
        audio.emit("playing");
        audio.currentTime = 42;
        audio.emit("timeupdate");
        failWith(audio, 2);
        await later();
        failWith(audio, 4);
        await later();
        expect(states.findLast(({ error }) => error)?.error).toMatchObject({
          code: "STREAM_FETCH_FAILED",
        });

        answer = fresh;
        // One that is paused before it plays doesn't lose the place either.
        const paused = manager.playSound(soundId);
        await flushMicrotasks();
        manager.pauseSound(soundId);
        await paused;
        const again = manager.playSound(soundId);
        await flushMicrotasks();
        const next = browser.audio();
        expect(next).not.toBe(audio);
        next.duration = 120;
        next.readyState = HTMLMediaElement.HAVE_METADATA;
        next.emit("loadedmetadata");
        expect(next.currentTime).toBe(42);
        next.readyState = 4;
        next.emit("canplay");
        await again;
      }
    );
  });

  test.each([
    ["goes on with a track that failed", providerTrack, "failed", 42],
    ["starts a track over that ended", providerTrack, "ended", undefined],
    ["joins a station live again", station, "failed", undefined],
  ] as const)("%s", async (_what, radio, status, startAt) => {
    const load = spyOn(MediaElementPlaybackSource.prototype, "load");
    const { manager, restore } = createMediaPlaybackHarness();
    try {
      const soundId = manager.createSound(radio, "sound", "native");
      const instance = getRegistry(manager).get(soundId);
      if (!instance) {
        throw new Error("sound was not created");
      }
      instance.playbackSource = {
        ...createPendingSource(),
        currentTime: 42,
        isActive: false,
        status,
      };
      const starting = manager.playSound(soundId).catch(() => undefined);
      await flushMicrotasks();
      expect(load.mock.calls.map(([, at]) => at)).toEqual([startAt]);
      manager.pauseSound(soundId);
      await starting;
    } finally {
      load.mockRestore();
      restore();
    }
  });

  test("goes on when it is paused while its effects still load", async () => {
    await withPlatform(fresh, async ({ browser, effects, manager }) => {
      const effectsLoaded = Promise.withResolvers<boolean>();
      effects.connectGraph = mock(() => effectsLoaded.promise);
      const soundId = manager.createSound(providerTrack, "track");
      const starting = manager.playSound(soundId);
      await flushMicrotasks();
      const audio = browser.audio();
      audio.duration = 120;
      audio.readyState = 4;
      audio.emit("canplay");
      audio.emit("playing");
      audio.currentTime = 7;
      audio.emit("timeupdate");
      manager.pauseSound(soundId);
      effectsLoaded.resolve(true);
      await starting;

      await manager.playSound(soundId);
      expect(audio.loadSources).toEqual([providerTrack.streamUrl]);
      expect(audio.currentTime).toBe(7);
      expect(audio.paused).toBe(false);
    });
  });

  test("goes on trying while its platform can't be reached", async () => {
    let answer = (): Promise<PlatformStreamResolution> =>
      Promise.reject(
        new PlatformUnreachableError({
          cause: new TypeError("Failed to fetch"),
        })
      );
    await withPlatform(
      () => answer(),
      async ({ browser, manager }, resolve) => {
        const soundId = manager.createSound(providerTrack, "track", "native");
        const states: AudioState[] = [];
        manager.subscribe(soundId, (state) => states.push(state));
        const starting = manager.playSound(soundId);
        await flushMicrotasks();
        const audio = browser.audio();
        audio.emit("canplay");
        await starting;
        audio.emit("playing");
        failWith(audio, 2);
        await later();
        failWith(audio, 2);
        await later();
        expect(resolve).toHaveBeenCalledTimes(1);
        expect(states.at(-1)).toMatchObject({ error: null });
        answer = fresh;
        for (let turn = 0; turn < 4 && audio.src !== FRESH; turn += 1) {
          failWith(audio, 2);
          await later();
        }
        expect(audio.src).toBe(FRESH);
      }
    );
  });

  test("says why a fresh address doesn't play, not why there was none before", async () => {
    let answer = (): Promise<PlatformStreamResolution> =>
      Promise.reject(
        new PlatformUnreachableError({
          cause: new TypeError("Failed to fetch"),
        })
      );
    await withPlatform(
      () => answer(),
      async ({ browser, manager }) => {
        const soundId = manager.createSound(providerTrack, "track", "native");
        const states: AudioState[] = [];
        manager.subscribe(soundId, (state) => states.push(state));
        const starting = manager.playSound(soundId);
        await flushMicrotasks();
        const audio = browser.audio();
        audio.emit("canplay");
        await starting;
        audio.emit("playing");
        failWith(audio, 2);
        await later();
        failWith(audio, 2);
        await later();
        answer = fresh;
        for (let turn = 0; turn < 30 && !states.at(-1)?.error; turn += 1) {
          failWith(audio, 2);
          await later();
        }
        expect(audio.src).toBe(FRESH);
        expect(states.at(-1)?.error?.message).toBe(
          "Audio stream failed to load"
        );
      }
    );
  });

  test("keeps to a graph Safari can play", async () => {
    await withPlatform(
      async () => ({
        streamFormat: "hls",
        streamUrl: "https://cf-hls-media.sndcdn.com/extensionless",
      }),
      async ({ browser, effects, manager }) => {
        Object.defineProperty(navigator, "userAgent", {
          value: "AppleWebKit/605.1.15 Version/27.0 Safari/605.1.15",
        });
        effects.connectGraph = mock(async () => true);
        const soundId = manager.createSound(providerTrack, "track");
        const starting = manager.playSound(soundId).catch((error) => error);
        await flushMicrotasks();
        const audio = browser.audio();
        failWith(audio, 4);
        await later();
        expect(await starting).toMatchObject({
          code: "UNSUPPORTED_RADIO_GRAPH",
        });
        expect(audio.loadSources).toEqual([providerTrack.streamUrl]);
        expect(manager.getSoundRadio(soundId)).toEqual(providerTrack);
      }
    );
  });

  test("a station has only its own", async () => {
    await withPlatform(fresh, async ({ browser, manager }, resolve) => {
      const soundId = manager.createSound(
        station,
        "single:station",
        "native",
        "station"
      );
      const starting = manager.playSound(soundId).catch(() => undefined);
      await flushMicrotasks();
      failWith(browser.audio(), 4);
      await later();
      await starting;
      expect(resolve).not.toHaveBeenCalled();
    });
  });
});
