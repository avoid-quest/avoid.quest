/** biome-ignore-all lint/performance/noJsxPropsBind: test harnesses pass inline handlers */
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  jest,
  mock,
  test,
} from "bun:test";

import { JSDOM } from "jsdom";

import {
  DEFAULT_INPUT_STRIP,
  DEFAULT_MEDIA_STRIP,
  DEFAULT_STATION_STRIP,
} from "@/lib/node-graph/schema";
import { pretendPlays } from "@/lib/player/fake-player";
import { standIn } from "@/lib/test-values";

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
  CustomEvent: dom.window.CustomEvent,
  cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
  DocumentFragment: dom.window.DocumentFragment,
  document: dom.window.document,
  Element: dom.window.Element,
  getComputedStyle: dom.window.getComputedStyle,
  HTMLElement: dom.window.HTMLElement,
  HTMLFormElement: dom.window.HTMLFormElement,
  HTMLInputElement: dom.window.HTMLInputElement,
  IntersectionObserver: ObserverStub,
  KeyboardEvent: dom.window.KeyboardEvent,
  MouseEvent: dom.window.MouseEvent,
  MutationObserver: dom.window.MutationObserver,
  Node: dom.window.Node,
  NodeFilter: dom.window.NodeFilter,
  navigator: dom.window.navigator,
  ResizeObserver: ObserverStub,
  requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
  SVGElement: dom.window.SVGElement,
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
type StripModule = typeof import("./source-strip");
let SourceStrip: StripModule["SourceStrip"];
let CompactSourceStrip: StripModule["CompactSourceStrip"];
let STRIP_CONTROLS: StripModule["STRIP_CONTROLS"];

const lane = pretendPlays("sound", "n:kexp");
Object.assign(lane.heard, { duration: 200, level: 0.5, position: 30 });

beforeAll(async () => {
  ({ CompactSourceStrip, SourceStrip, STRIP_CONTROLS } =
    await import("./source-strip"));
});

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  cleanup();
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
  lane.level.mockClear();
});

afterAll(() => {
  lane.stop();
});

const noop = () => undefined;

type Kind = keyof StripModule["STRIP_CONTROLS"];

function renderStrip(
  kind: Kind,
  overrides: Partial<Parameters<StripModule["SourceStrip"]>[0]> = {}
) {
  const media =
    kind === "platform" || kind === "file"
      ? {
          canCueListen: false,
          onJumpToCue: noop,
          onSeek: noop,
          onSetCue: noop,
          soundId: "sound",
          strip: DEFAULT_MEDIA_STRIP,
        }
      : undefined;
  let strip: Parameters<StripModule["SourceStrip"]>[0]["strip"] =
    DEFAULT_STATION_STRIP;
  if (media) {
    strip = DEFAULT_MEDIA_STRIP;
  } else if (kind === "deviceIn") {
    strip = DEFAULT_INPUT_STRIP;
  }
  return render(
    <SourceStrip
      input={
        kind === "deviceIn"
          ? {
              canGoLive: true,
              channelSelection: { left: 0, right: 1 },
              echoCancellation: false,
              isLoading: false,
              isPlaying: false,
              onChannelsChange: noop,
              onEchoCancellationChange: noop,
              onToggleLive: noop,
              strip: DEFAULT_INPUT_STRIP,
            }
          : undefined
      }
      kind={kind}
      media={media}
      muted={false}
      onStripChange={noop}
      onToggleMute={noop}
      soundId="sound"
      station={
        kind === "station"
          ? {
              bitrate: 128,
              codec: "MP3",
              format: "hls",
              isBuffering: true,
              isPlaying: true,
            }
          : undefined
      }
      strip={strip}
      target="Source"
      {...overrides}
    />
  );
}

/** What the DOM shows for each control a kind could have. */
function shown(view: ReturnType<typeof renderStrip>) {
  const slider = (name: string) =>
    view.queryByRole("slider", { name }) !== null;
  const button = (name: string) =>
    view.queryByRole("button", { name }) !== null;
  return {
    bitrate: view.queryByText("Bitrate") !== null,
    buffering: view.queryByText("Buffering…") !== null,
    channels: view.queryByRole("combobox", { name: "Input channels" }) !== null,
    codec: view.queryByText("Codec") !== null,
    cue: button("Set cue"),
    echoCancellation: view.queryByText("Echo cancellation") !== null,
    format: view.queryByText("Format") !== null,
    keyLock: button("Key lock Source"),
    loop: button("Loop Source"),
    monitor: button("Go live Source"),
    mute: button("Mute channel Source"),
    pan: slider("Pan Source"),
    seek: slider("Seek position"),
    solo: button("Solo Source"),
    speed: slider("Speed Source"),
    trim: slider("Trim Source"),
  };
}

describe("SourceStrip", () => {
  test.each(["station", "platform", "file", "deviceIn"] as const)(
    "a %s shows exactly the controls its kind has",
    async (kind) => {
      const view = renderStrip(kind);
      // The seek bar appears once the first position poll lands.
      await act(() => jest.advanceTimersByTimeAsync(50));
      const controls = new Set(STRIP_CONTROLS[kind]);
      const expected = Object.fromEntries(
        Object.keys(shown(view)).map((control) => [
          control,
          controls.has(control as never),
        ])
      );
      expect<Record<string, boolean>>(shown(view)).toEqual(expected);
    }
  );

  test("a Station reads its stream: buffering, HLS, bitrate and codec", () => {
    const view = renderStrip("station");
    expect(view.getByText("Buffering…")).toBeTruthy();
    expect(view.getByText("HLS")).toBeTruthy();
    expect(view.getByText("128 kbps")).toBeTruthy();
    expect(view.getByText("MP3")).toBeTruthy();
  });

  test("cue listen shows only when a cue output can play it", () => {
    const media = {
      canCueListen: true,
      onJumpToCue: noop,
      onSeek: noop,
      onSetCue: noop,
      soundId: "sound",
      strip: DEFAULT_MEDIA_STRIP,
    };
    expect(
      renderStrip("file").queryByRole("button", { name: "Cue listen Source" })
    ).toBeNull();
    cleanup();
    expect(
      renderStrip("file", { media }).getByRole("button", {
        name: "Cue listen Source",
      })
    ).toBeTruthy();
  });

  test("the seek bar, Set cue and Cue call through once the track can seek", async () => {
    const onSetCue = mock(() => undefined);
    const onJumpToCue = mock(() => undefined);
    const onSeek = mock((_position: number) => undefined);
    const media = {
      canCueListen: false,
      onJumpToCue,
      onSeek,
      onSetCue,
      soundId: "sound",
      strip: { ...DEFAULT_MEDIA_STRIP, cue: 42 },
    };
    const view = renderStrip("platform", {
      media,
      strip: media.strip,
    });
    await act(() => jest.advanceTimersByTimeAsync(50));
    act(() => {
      fireEvent.click(view.getByRole("button", { name: "Set cue" }));
      fireEvent.click(view.getByRole("button", { name: "Cue: jump to 0:42" }));
    });
    expect(onSetCue).toHaveBeenCalledTimes(1);
    expect(onJumpToCue).toHaveBeenCalledTimes(1);

    act(() => {
      fireEvent.keyDown(view.getByRole("slider", { name: "Seek position" }), {
        key: "ArrowRight",
      });
    });
    expect(onSeek).toHaveBeenCalledWith(40);
  });

  test("the meter asks for the lane's sound, and no more once it is gone", async () => {
    const view = renderStrip("station", { soundId: "sound" });
    await act(() => jest.advanceTimersByTimeAsync(150));
    expect(lane.level).toHaveBeenCalledWith("n:kexp");
    view.unmount();
    lane.level.mockClear();
    await act(() => jest.advanceTimersByTimeAsync(150));
    expect(lane.level).not.toHaveBeenCalled();
  });

  test("solo and key lock are strip changes", () => {
    const onStripChange = mock((_patch: object) => undefined);
    const view = renderStrip("file", { onStripChange });
    act(() => {
      fireEvent.click(view.getByRole("button", { name: "Solo Source" }));
      fireEvent.click(view.getByRole("button", { name: "Key lock Source" }));
    });
    expect(onStripChange.mock.calls).toEqual([
      [{ solo: true }],
      [{ keyLock: false }],
    ]);
  });

  test("a trailing strip update keeps every control changed in its throttle window", async () => {
    const onStripChange = mock((_patch: object) => undefined);
    const view = renderStrip("file", { onStripChange });
    act(() => {
      fireEvent.keyDown(view.getByRole("slider", { name: "Trim Source" }), {
        key: "ArrowUp",
      });
      fireEvent.keyDown(view.getByRole("slider", { name: "Pan Source" }), {
        key: "ArrowRight",
      });
      fireEvent.keyDown(view.getByRole("slider", { name: "Speed Source" }), {
        key: "ArrowUp",
      });
    });
    expect(onStripChange.mock.calls).toEqual([[{ trimDb: 0.5 }]]);
    await act(() => jest.advanceTimersByTimeAsync(60));
    expect(onStripChange.mock.calls).toEqual([
      [{ trimDb: 0.5 }],
      [{ pan: 0.01, speed: Number((0.5 * 4 ** 0.51).toPrecision(12)) }],
    ]);
  });

  test("each pending field keeps its latest clamped value", async () => {
    const onStripChange = mock((_patch: object) => undefined);
    const view = renderStrip("file", { onStripChange });
    act(() => {
      fireEvent.keyDown(view.getByRole("slider", { name: "Trim Source" }), {
        key: "ArrowUp",
      });
      fireEvent.keyDown(view.getByRole("slider", { name: "Pan Source" }), {
        key: "Home",
      });
      fireEvent.keyDown(view.getByRole("slider", { name: "Speed Source" }), {
        key: "End",
      });
      fireEvent.keyDown(view.getByRole("slider", { name: "Pan Source" }), {
        key: "End",
      });
    });
    await act(() => jest.advanceTimersByTimeAsync(60));
    expect(onStripChange.mock.calls).toEqual([
      [{ trimDb: 0.5 }],
      [{ pan: 1, speed: 2 }],
    ]);
  });

  test("unmount cancels pending strip edits", async () => {
    const onStripChange = mock((_patch: object) => undefined);
    const view = renderStrip("file", { onStripChange });
    act(() => {
      fireEvent.keyDown(view.getByRole("slider", { name: "Trim Source" }), {
        key: "ArrowUp",
      });
      fireEvent.keyDown(view.getByRole("slider", { name: "Pan Source" }), {
        key: "ArrowRight",
      });
    });
    view.unmount();
    await act(() => jest.advanceTimersByTimeAsync(60));
    expect(onStripChange.mock.calls).toEqual([[{ trimDb: 0.5 }]]);
  });
});

describe("CompactSourceStrip", () => {
  test("M, S and pan sit beside the meter and call through", () => {
    const onToggleMute = mock(() => undefined);
    const onToggleSolo = mock(() => undefined);
    const onPanChange = mock((_pan: number) => undefined);
    const view = render(
      <CompactSourceStrip
        muted={false}
        onPanChange={onPanChange}
        onToggleMute={onToggleMute}
        onToggleSolo={onToggleSolo}
        pan={0}
        solo={false}
        soundId="sound"
        target="KEXP"
      />
    );
    act(() => {
      fireEvent.click(view.getByRole("button", { name: "Mute channel KEXP" }));
      fireEvent.click(view.getByRole("button", { name: "Solo KEXP" }));
      fireEvent.keyDown(view.getByRole("slider", { name: "Pan KEXP" }), {
        key: "ArrowRight",
      });
    });
    expect(onToggleMute).toHaveBeenCalledTimes(1);
    expect(onToggleSolo).toHaveBeenCalledTimes(1);
    expect(onPanChange).toHaveBeenCalledWith(0.01);
    expect(view.getByTitle("Level after the fader")).toBeTruthy();
    expect(view.getByRole("meter", { name: "KEXP level" })).toBeTruthy();
  });

  test("another source's solo shows this one silenced, S still unpressed", () => {
    const view = render(
      <CompactSourceStrip
        muted={false}
        onPanChange={noop}
        onToggleMute={noop}
        onToggleSolo={noop}
        pan={0}
        solo={false}
        soloedOut
        soundId="sound"
        target="KEXP"
      />
    );
    const solo = view.getByRole("button", { name: "Solo KEXP" });
    expect(solo.getAttribute("aria-pressed")).toBe("false");
    expect(solo.getAttribute("title")).toBe(
      "Silenced: another source is soloed"
    );
    expect(
      view.container
        .querySelector('[data-slot="strip-meter"]')
        ?.getAttribute("data-soloed-out")
    ).toBe("true");
  });
});

test("offscreen meters unsubscribe, cancel queued frames and resume when visible", async () => {
  const { StripMeter } = await import("./source-strip");
  const observers: {
    callback: IntersectionObserverCallback;
    target?: Element;
    root: Element | Document | null;
    disconnect: ReturnType<typeof mock>;
  }[] = [];
  class VisibilityObserver {
    entry: (typeof observers)[number];
    constructor(
      callback: IntersectionObserverCallback,
      options?: IntersectionObserverInit
    ) {
      this.entry = {
        callback,
        disconnect: mock(() => undefined),
        root: options?.root ?? null,
      };
      observers.push(this.entry);
    }
    observe(target: Element) {
      this.entry.target = target;
    }
    disconnect() {
      this.entry.disconnect();
    }
  }
  const previous = globalThis.IntersectionObserver;
  Object.defineProperty(globalThis, "IntersectionObserver", {
    configurable: true,
    value: VisibilityObserver,
    writable: true,
  });
  try {
    const rendered = mock(() => undefined);
    const { Profiler } = await import("react");
    const view = render(
      <div className="react-flow">
        <Profiler id="meter" onRender={rendered}>
          <StripMeter soundId="sound" target="KEXP" />
        </Profiler>
      </div>
    );
    // The meter also watches whether it is in view; pick the strip's.
    const observer = observers.find(
      (entry) => entry.target?.getAttribute("data-slot") === "strip-meter"
    );
    if (!observer) {
      throw new Error("Missing meter observer");
    }
    expect(observer.root).toBe(view.container.firstElementChild);
    await act(() => jest.advanceTimersByTimeAsync(150));
    expect(lane.level).toHaveBeenCalled();
    act(() =>
      observer.callback(
        [standIn<IntersectionObserverEntry>({ isIntersecting: false })],
        standIn<IntersectionObserver>({})
      )
    );
    lane.level.mockClear();
    const count = rendered.mock.calls.length;
    await act(() => jest.advanceTimersByTimeAsync(150));
    expect(lane.level).not.toHaveBeenCalled();
    expect(rendered).toHaveBeenCalledTimes(count);
    expect(
      view.container.querySelector('[data-slot="strip-meter"]')
    ).toBeTruthy();
    act(() =>
      observer.callback(
        [standIn<IntersectionObserverEntry>({ isIntersecting: true })],
        standIn<IntersectionObserver>({})
      )
    );
    await act(() => jest.advanceTimersByTimeAsync(150));
    expect(lane.level).toHaveBeenCalled();
    // Out and in again at once, as when a patch is fitted right after it opened.
    act(() =>
      observer.callback(
        [
          standIn<IntersectionObserverEntry>({ isIntersecting: false }),
          standIn<IntersectionObserverEntry>({ isIntersecting: true }),
        ],
        standIn<IntersectionObserver>({})
      )
    );
    lane.level.mockClear();
    await act(() => jest.advanceTimersByTimeAsync(150));
    expect(lane.level).toHaveBeenCalled();
    view.unmount();
    expect(observer.disconnect).toHaveBeenCalledTimes(1);
  } finally {
    Object.defineProperty(globalThis, "IntersectionObserver", {
      configurable: true,
      value: previous,
      writable: true,
    });
  }
});
