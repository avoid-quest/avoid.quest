import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  jest,
  mock,
  spyOn,
  test,
} from "bun:test";

import { JSDOM } from "jsdom";

import { initializePlaybackSessions } from "@/lib/collections/playback-sessions";
import { pretendDecks } from "@/lib/player/fake-decks";
import { pretendPlays } from "@/lib/player/fake-player";
import { resetPlaybackChannelRuntime } from "@/lib/stores/playback-runtime-store";

import { installAnimationTestEnvironment } from "../shared/animation-test-utils";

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

// React DOM checks for input events when it loads, so it loads after the DOM.
const { act, cleanup, fireEvent, render } =
  await import("@testing-library/react");
const { MixerMaster } = await import("./mixer-master");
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
  let decks: ReturnType<typeof pretendDecks>;
  beforeEach(async () => {
    await initializePlaybackSessions();
    decks = pretendDecks();
  });

  afterEach(() => {
    cleanup();
    decks.stop();
    resetPlaybackChannelRuntime("deck-a");
  });

  test.each(["Deck A level", "Master level"])(
    "sixty samples move the meter %s without rendering the controls",
    async (name) => {
      const clock = installAnimationTestEnvironment();
      // The frames and their time are moved by hand below.
      jest.useFakeTimers({
        doNotFake: [
          "cancelAnimationFrame",
          "performance",
          "requestAnimationFrame",
        ],
      });
      const deck = pretendPlays("sound-a");
      const formatPercent = spyOn(formatUtils, "formatPercent");
      try {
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
        const play = (loud: number) => {
          deck.heard.level = loud;
        };
        play(0.01);
        // Silent, a meter looks only ten times a second.
        await jest.advanceTimersByTimeAsync(150);
        for (let tick = 1; tick <= 60; tick += 1) {
          play(tick / 100);
          clock.advance(1000 / 60);
        }
        // It says its level once a second.
        for (let tick = 1; tick <= 65; tick += 1) {
          clock.advance(1000 / 60);
        }
        // 0.6 of full scale is -4.4 dBFS.
        expect(meter.getAttribute("aria-valuenow")).toBe("-4");
        expect(formatPercent.mock.calls.length).toBe(baseline);
      } finally {
        cleanup();
        deck.stop();
        formatPercent.mockRestore();
        jest.useRealTimers();
        clock.restore();
      }
    }
  );

  test("the fader sets the volume that it was moved to", () => {
    const change = spyOn(decks.decks.deck("deck-a"), "change");
    jest.useFakeTimers();
    try {
      const view = renderDeckAChannel();
      fireEvent.keyDown(view.getByRole("slider", { name: "Deck A volume" }), {
        key: "ArrowDown",
      });
      expect(change.mock.calls).toEqual([[{ type: "volume", volume: 0.99 }]]);
    } finally {
      jest.useRealTimers();
      change.mockRestore();
    }
  });

  test.each([false, true])("a press turns cue from %p to the other", (isOn) => {
    const onCueChange = mock((_isOn: boolean) => undefined);
    const view = render(
      <MixerChannel
        cueEnabled={isOn}
        deckId="deck-a"
        isCueActive
        onCueChange={onCueChange}
      />
    );
    fireEvent.click(view.getByRole("button", { name: "cue" }));
    expect(onCueChange.mock.calls).toEqual([[!isOn]]);
  });

  test.each([
    "Deck A volume",
    "Deck A filter",
    "Deck A effects mix",
    "Deck A pan",
    "Deck A speed",
  ])("throttles %s writes to the deck", (name) => {
    const change = spyOn(decks.decks.deck("deck-a"), "change");
    jest.useFakeTimers();
    try {
      const view = renderDeckAChannel();
      const control = view.getByRole("slider", { name });

      for (let step = 0; step < 10; step += 1) {
        fireEvent.keyDown(control, { key: "ArrowUp" });
      }

      // Leading call now; the trailing one lands after the throttle window.
      expect(change).toHaveBeenCalledTimes(1);
      act(() => {
        jest.advanceTimersByTime(32);
      });
      expect(change).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
      change.mockRestore();
    }
  });
});
