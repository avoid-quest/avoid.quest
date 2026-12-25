import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  jest,
  spyOn,
  test,
} from "bun:test";

import { act, cleanup, fireEvent, render } from "@testing-library/react";
// @ts-expect-error jsdom types are not installed in this workspace.
import { JSDOM } from "jsdom";

import { AudioManager } from "@/lib/audio";
import type { MeterLevel } from "@/lib/audio/manager/meter-service";
import { getAudioContextManager } from "@/lib/audio/playback/audio-context";
import { initializePlaybackSessions } from "@/lib/collections/playback-sessions";
import { getDjDeckModule } from "@/lib/dj-deck";
import { onOwnEngine } from "@/lib/on-player/own-engine.test-helpers";
import {
  resetPlaybackChannelRuntime,
  setPlaybackChannelSoundId,
} from "@/lib/stores/playback-runtime-store";

import { installAnimationTestEnvironment } from "../shared/animation-test-utils";
import { MixerMaster } from "./mixer-master";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://radio.test",
});

class ObserverStub {
  disconnect() {
    // JSDOM does not perform layout.
  }

  observe() {
    // JSDOM does not perform layout.
  }

  unobserve() {
    // JSDOM does not perform layout.
  }
}

for (const [key, value] of Object.entries({
  cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
  document: dom.window.document,
  Element: dom.window.Element,
  getComputedStyle: dom.window.getComputedStyle,
  HTMLElement: dom.window.HTMLElement,
  HTMLFormElement: dom.window.HTMLFormElement,
  IntersectionObserver: ObserverStub,
  MutationObserver: dom.window.MutationObserver,
  Node: dom.window.Node,
  navigator: dom.window.navigator,
  ResizeObserver: ObserverStub,
  requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
  window: dom.window,
})) {
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value,
    writable: true,
  });
}

Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
  configurable: true,
  value: true,
  writable: true,
});

let MixerChannel: (typeof import("./mixer-channel"))["MixerChannel"];
let formatUtils: typeof import("../shared/format-utils");

beforeAll(async () => {
  ({ MixerChannel } = await import("./mixer-channel"));
  formatUtils = await import("../shared/format-utils");
});

const handleCueChange = () => undefined;

function renderDeckAChannel() {
  return render(
    <MixerChannel
      cueEnabled={false}
      deckId="deck-a"
      isCueActive={false}
      onCueChange={handleCueChange}
    />
  );
}

describe("MixerChannel", () => {
  onOwnEngine();
  beforeEach(async () => {
    await initializePlaybackSessions();
  });

  afterEach(() => {
    cleanup();
    resetPlaybackChannelRuntime("deck-a");
  });

  test.each(["Deck A level", "Master level"])(
    "sixty samples move the meter %s without rendering the controls",
    async (name) => {
      const clock = installAnimationTestEnvironment();
      let publish: ((level: MeterLevel) => void) | undefined;
      const audio = AudioManager.getInstance();
      const deck = spyOn(audio, "subscribeMeter").mockImplementation(
        (soundId, listener) => {
          expect(soundId).toBe("sound-a");
          publish = listener;
          return () => undefined;
        }
      );
      const master = spyOn(audio, "subscribeMasterMeter").mockImplementation(
        (listener) => {
          publish = listener;
          return () => undefined;
        }
      );
      const formatPercent = spyOn(formatUtils, "formatPercent");
      Object.defineProperty(getAudioContextManager(), "state", {
        configurable: true,
        value: "running",
      });
      try {
        setPlaybackChannelSoundId("deck-a", "sound-a");
        const view =
          name === "Master level"
            ? render(
                <MixerMaster
                  headphoneVolume={1}
                  isCueActive={true}
                  masterVolume={1}
                  onHeadphoneVolumeChange={handleCueChange}
                  onMasterVolumeChange={handleCueChange}
                />
              )
            : renderDeckAChannel();
        const meter = view.getByRole("meter", { name });
        const baseline = formatPercent.mock.calls.length;
        const play = (loud: number) =>
          publish?.({
            leftPeak: loud,
            leftRms: loud,
            rightPeak: loud,
            rightRms: loud,
          });
        play(0.01);
        // Silent, a meter looks only ten times a second.
        await Bun.sleep(150);
        for (let tick = 1; tick <= 60; tick += 1) {
          play(tick / 100);
          clock.advance(1000 / 60);
        }
        const bar = meter.querySelector<HTMLElement>(
          "[data-slot=level-meter-rms]"
        );
        // 0.6 of full scale is -4.4 dBFS: 16 % of the scale lies above it.
        expect(bar?.style.clipPath).toMatch(/^inset\(1[5-8]\.\d% /);
        expect(formatPercent.mock.calls.length).toBe(baseline);
      } finally {
        Reflect.deleteProperty(getAudioContextManager(), "state");
        cleanup();
        deck.mockRestore();
        master.mockRestore();
        formatPercent.mockRestore();
        clock.restore();
      }
    }
  );

  test.each([
    "Deck A volume",
    "Deck A filter",
    "Deck A effects mix",
    "Deck A pan",
    "Deck A speed",
  ])("throttles %s writes to the deck", async (name) => {
    const change = spyOn(getDjDeckModule().deck("deck-a"), "change");
    jest.useFakeTimers();
    try {
      const view = renderDeckAChannel();
      const control = view.getByRole("slider", { name });

      for (let step = 0; step < 10; step += 1) {
        fireEvent.keyDown(control, { key: "ArrowUp" });
      }

      // Leading call now; the trailing one lands after the throttle window.
      expect(change).toHaveBeenCalledTimes(1);
      await act(() => {
        jest.advanceTimersByTime(32);
      });
      expect(change).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
      change.mockRestore();
    }
  });
});
