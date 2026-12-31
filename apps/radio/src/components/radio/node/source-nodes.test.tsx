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
  spyOn,
  test,
} from "bun:test";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { JSDOM } from "jsdom";
import { useState } from "react";

import type { Radio } from "@/lib/audio";
import { DEFAULT_MEDIA_STRIP } from "@/lib/node-graph/schema";
import {
  forgetLocalFileUrls,
  keepLocalFileUrl,
} from "@/lib/node-graph/sources";
import { present, standIn } from "@/lib/test-values";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://radio.test",
});
dom.window.Element.prototype.getAnimations = () => [];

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
  Event: dom.window.Event,
  fetch: () => Promise.reject(new Error("offline")),
  getComputedStyle: dom.window.getComputedStyle,
  HTMLElement: dom.window.HTMLElement,
  HTMLFormElement: dom.window.HTMLFormElement,
  HTMLInputElement: dom.window.HTMLInputElement,
  IntersectionObserver: ObserverStub,
  MutationObserver: dom.window.MutationObserver,
  Node: dom.window.Node,
  NodeFilter: dom.window.NodeFilter,
  navigator: dom.window.navigator,
  ResizeObserver: ObserverStub,
  // Radix Tabs (DJ's file form) schedules on animation frames.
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

// The real discovery over offline directories: only saved stations match.
const { createStationDiscovery } =
  await import("@/lib/stations/station-discovery");
const adapters = await import("@/lib/stations/station-discovery-adapters");
const offline = { search: () => Promise.resolve([]) };
const discovery = spyOn(
  adapters,
  "createProductionStationDiscovery"
).mockImplementation(() =>
  createStationDiscovery({
    radioBrowser: offline,
    radioGarden: offline,
    streamProbe: { prepare: () => Promise.resolve(null) },
  })
);
afterAll(() => discovery.mockRestore());

// Spy on the loader while exercising the real TanStack mutation hook.
// A module mock here leaks into later DJ SearchResults tests in Bun.
const platformLoads: string[] = [];
let platformResult: Radio | null = null;
let platformItemLoader: typeof import("@/lib/platform-item-loader");
let loadPlatformItem: ReturnType<
  typeof spyOn<typeof platformItemLoader, "loadPlatformItem">
>;
beforeEach(() => {
  jest.useFakeTimers();
  loadPlatformItem = spyOn(
    platformItemLoader,
    "loadPlatformItem"
  ).mockImplementation((url) => {
    platformLoads.push(url);
    return Promise.resolve(
      platformResult
        ? { radio: platformResult, success: true }
        : {
            code: "UNSUPPORTED_PLATFORM_URL",
            error: "Unsupported platform URL",
            success: false,
          }
    );
  });
});

// React DOM checks for input events when it loads, so it loads after the DOM.
const { act, cleanup, fireEvent, render, waitFor } =
  await import("@testing-library/react");

afterEach(() => {
  cleanup();
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
  loadPlatformItem.mockRestore();
  platformLoads.length = 0;
  platformResult = null;
  forgetLocalFileUrls();
});

let TrackNodeBody: (typeof import("./track-node"))["TrackNodeBody"];
let FileNodeBody: (typeof import("./file-node"))["FileNodeBody"];
let FileNodeContent: (typeof import("./file-content"))["FileNodeContent"];
let NodeActionsProvider: (typeof import("./node-actions"))["NodeActionsProvider"];
let beginSourceRequest: (typeof import("./use-node-radio-management"))["beginSourceRequest"];
let StationNodeBody: (typeof import("./station-node"))["StationNodeBody"];

beforeAll(async () => {
  platformItemLoader = await import("@/lib/platform-item-loader");
  ({ TrackNodeBody } = await import("./track-node"));
  ({ FileNodeBody } = await import("./file-node"));
  ({ FileNodeContent } = await import("./file-content"));
  ({ NodeActionsProvider } = await import("./node-actions"));
  ({ beginSourceRequest } = await import("./use-node-radio-management"));
  ({ StationNodeBody } = await import("./station-node"));
});

const noop = () => undefined;

const transport = {
  isLoading: false,
  isPlaying: false,
  muted: false,
  onToggleMute: noop,
  onTogglePlayPause: noop,
  onVolumeChange: noop,
  volume: 1,
};

const video: Radio = {
  id: "yt-abc",
  name: "A video",
  platformMetadata: {
    itemType: "video",
    platform: "youtube",
    url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    videoId: "abc",
  },
  streamUrl: "https://media.example/abc.m4a",
};

function withClient(children: React.ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

/** A Track that fills itself, as the canvas does through the store. */
function TrackHarness({ onFill }: { onFill: (radio: Radio) => void }) {
  const [radio, setRadio] = useState<Radio | null>(null);
  return withClient(
    <TrackNodeBody
      data={{ muted: false, radio, strip: DEFAULT_MEDIA_STRIP, volume: 1 }}
      error={null}
      onLoad={(picked) => {
        onFill(picked);
        setRadio(picked);
      }}
      onSearchPlatformChange={noop}
      {...transport}
    />
  );
}

function pasteLink(
  view: ReturnType<typeof render>,
  name: string | RegExp,
  url: string
) {
  const field = view.getByRole(
    name === "Search stations" ? "combobox" : "searchbox",
    { name }
  );
  fireEvent.focusIn(field);
  fireEvent.change(field, { target: { value: url } });
  return field;
}

describe("TrackNodeBody", () => {
  test("an empty Track uses the shared source selector and search", () => {
    const onSearchPlatformChange = mock(() => undefined);
    const view = render(
      withClient(
        <TrackNodeBody
          data={{
            muted: false,
            radio: null,
            strip: DEFAULT_MEDIA_STRIP,
            volume: 1,
          }}
          error={null}
          onLoad={noop}
          onSearchPlatformChange={onSearchPlatformChange}
          {...transport}
        />
      )
    );

    const platformSelect = view.getByRole("combobox", { name: "Platform" });
    expect(platformSelect).toBeTruthy();
    expect(
      view.getByRole("searchbox", { name: "Search or paste a link" })
    ).toBeTruthy();
    fireEvent.click(platformSelect);
    const options = view.getAllByRole("option");
    expect(options.map((option) => option.textContent?.trim())).toContain(
      "Radio Browser"
    );
    const soundcloud = options.find(
      (option) => option.textContent?.trim() === "SoundCloud"
    );
    if (!soundcloud) {
      throw new Error("Missing SoundCloud option");
    }
    fireEvent.pointerDown(soundcloud);
    fireEvent.click(soundcloud);
    expect(onSearchPlatformChange).toHaveBeenCalledWith("soundcloud");
  });

  test("a pasted radio stream link hands off instead of searching", () => {
    const onStreamLink = mock((_url: string) => undefined);
    const view = render(
      withClient(
        <TrackNodeBody
          data={{
            muted: false,
            radio: null,
            strip: DEFAULT_MEDIA_STRIP,
            volume: 1,
          }}
          error={null}
          onLoad={noop}
          onSearchPlatformChange={noop}
          onStreamLink={onStreamLink}
          {...transport}
        />
      )
    );

    const field = pasteLink(
      view,
      "Search or paste a link",
      "https://stream.example/live"
    );
    fireEvent.submit(present(field.closest("form")));

    expect(onStreamLink).toHaveBeenCalledWith("https://stream.example/live");
    expect(platformLoads).toEqual([]);
  });

  test("a pasted YouTube link loads through DJ's track loader and fills the Track", async () => {
    platformResult = video;
    const onFill = mock((_radio: Radio) => undefined);
    const view = render(<TrackHarness onFill={onFill} />);

    const field = pasteLink(
      view,
      "Search or paste a link",
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
    );
    fireEvent.submit(present(field.closest("form")));

    await waitFor(() => expect(onFill).toHaveBeenCalledWith(video));
    expect(platformLoads).toEqual([
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    ]);
    expect(view.getByRole("button", { name: "Play A video" })).toBeTruthy();
    expect(view.getByText("YouTube")).toBeTruthy();
  });
});

describe("FileNodeBody", () => {
  const picked: Radio = {
    id: "local-file-file-1",
    name: "Demo",
    platformMetadata: {
      displayName: "Demo",
      duration: 10,
      fileName: "demo.mp3",
      fileSize: 100,
      itemType: "track",
      mimeType: "audio/mpeg",
      objectUrl: "blob:https://radio.test/demo",
      platform: "local-file",
      url: "",
    },
    streamUrl: "blob:https://radio.test/demo",
  };

  function renderFile(
    radio: Radio | null,
    onLoadFile = mock(() => Promise.resolve(null))
  ) {
    return {
      onLoadFile,
      view: render(
        <FileNodeBody
          data={{ muted: false, radio, strip: DEFAULT_MEDIA_STRIP, volume: 1 }}
          error={null}
          onLoadFile={onLoadFile}
          onLoadUrl={() => Promise.resolve(null)}
          {...transport}
        />
      ),
    };
  }

  test("an empty File is DJ's file form, and a picked file loads", async () => {
    const { onLoadFile, view } = renderFile(null);

    expect(view.getByRole("tab", { name: "Local file" })).toBeTruthy();
    expect(view.getByRole("tab", { name: "Remote URL" })).toBeTruthy();
    const input = present(
      view.container.querySelector<HTMLInputElement>("input[type=file]")
    );
    const file = new File(["x"], "demo.mp3", { type: "audio/mpeg" });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => expect(onLoadFile).toHaveBeenCalledWith(file));
  });

  test("a local file from an earlier page asks to be picked again", () => {
    const { view } = renderFile(picked);

    expect(view.getByText("Pick the file again")).toBeTruthy();
    expect(view.getByText("Demo")).toBeTruthy();
    expect(view.queryByRole("button", { name: "Play Demo" })).toBeNull();
  });

  test("a file picked in this page plays", () => {
    keepLocalFileUrl(picked.streamUrl);
    const { view } = renderFile(picked);

    expect(view.queryByText("Pick the file again")).toBeNull();
    expect(view.getByRole("button", { name: "Play Demo" })).toBeTruthy();
  });
});

describe("FileNodeContent", () => {
  /** An <audio> probe whose metadata arrives when the test says. */
  class ProbeAudio {
    static made: ProbeAudio[] = [];
    duration = 10;
    preload = "";
    src = "";
    readonly listeners = new Map<string, () => void>();

    constructor() {
      ProbeAudio.made.push(this);
    }

    addEventListener(type: string, listener: () => void) {
      this.listeners.set(type, listener);
    }

    removeEventListener(type: string) {
      this.listeners.delete(type);
    }
  }

  test("a file picked earlier yields to a newer pick in the other view, even when it loads last", async () => {
    const originalAudio = globalThis.Audio;
    Object.defineProperty(globalThis, "Audio", {
      configurable: true,
      value: ProbeAudio,
      writable: true,
    });
    ProbeAudio.made = [];
    const filled: string[] = [];
    const actions = standIn<import("./node-actions").NodeActions>({
      fillSource: (
        nodeId: string,
        radio: Radio,
        isCurrent = beginSourceRequest(nodeId)
      ) => {
        if (isCurrent()) {
          filled.push(radio.name);
        }
        return Promise.resolve();
      },
      inspectNode: noop,
      removeNode: noop,
    });
    const data = {
      muted: false,
      radio: null,
      strip: DEFAULT_MEDIA_STRIP,
      volume: 1,
    };
    try {
      const view = render(
        <NodeActionsProvider value={actions}>
          <section aria-label="Patch">
            <FileNodeContent data={data} id="file-race" />
          </section>
          <section aria-label="Inspector">
            <FileNodeContent data={data} id="file-race" />
          </section>
        </NodeActionsProvider>
      );
      const pick = (region: string, name: string) => {
        const input = present(
          view
            .getByRole("region", { name: region })
            .querySelector<HTMLInputElement>("input[type=file]")
        );
        fireEvent.change(input, {
          target: { files: [new File(["x"], name, { type: "audio/mpeg" })] },
        });
      };
      const loaded = async (probe: ProbeAudio | undefined) => {
        await act(async () => {
          probe?.listeners.get("loadedmetadata")?.();
          await jest.advanceTimersByTimeAsync(0);
        });
      };

      pick("Patch", "first.mp3");
      pick("Inspector", "second.mp3");
      const [first, second] = ProbeAudio.made;
      await loaded(second);
      expect(filled).toEqual(["second"]);
      await loaded(first);
      expect(filled).toEqual(["second"]);
    } finally {
      Object.defineProperty(globalThis, "Audio", {
        configurable: true,
        value: originalAudio,
        writable: true,
      });
    }
  });
});

describe("StationNodeBody: a pasted stream", () => {
  test("offers the link instead of a search, and plays it", async () => {
    const onSubmitUrl = mock((_url: string, _signal: AbortSignal) =>
      Promise.resolve(null)
    );
    const view = render(
      withClient(
        <StationNodeBody
          error={null}
          onSelectDiscovered={noop}
          onSelectLocal={noop}
          onSubmitUrl={onSubmitUrl}
          radio={null}
          radios={[]}
          {...transport}
        />
      )
    );

    const field = pasteLink(
      view,
      "Search stations",
      "https://stream.example/live"
    );
    fireEvent.keyDown(field, { key: "Enter" });

    await waitFor(() =>
      expect(onSubmitUrl).toHaveBeenCalledWith(
        "https://stream.example/live",
        expect.any(AbortSignal)
      )
    );
  });

  test("says why a link didn't load", async () => {
    const view = render(
      withClient(
        <StationNodeBody
          error={null}
          onSelectDiscovered={noop}
          onSelectLocal={noop}
          onSubmitUrl={() => Promise.resolve("The stream could not be reached")}
          radio={null}
          radios={[]}
          {...transport}
        />
      )
    );

    const field = pasteLink(
      view,
      "Search stations",
      "https://stream.example/down"
    );
    fireEvent.keyDown(field, { key: "Enter" });

    await waitFor(() =>
      expect(view.getByRole("alert").textContent).toBe(
        "The stream could not be reached"
      )
    );
  });
});
