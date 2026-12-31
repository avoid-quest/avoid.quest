/** biome-ignore-all lint/performance/noJsxPropsBind: test harnesses pass inline handlers */
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  spyOn,
  test,
} from "bun:test";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useSelector } from "@tanstack/react-store";
import { JSDOM } from "jsdom";

import { createNodeStore } from "@/lib/node-graph/node-store";
import { DEFAULT_MEDIA_STRIP, nodeGraphSchema } from "@/lib/node-graph/schema";
import { present } from "@/lib/test-values";

import type { NodeActions } from "./node-actions";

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
  CustomEvent: dom.window.CustomEvent,
  DocumentFragment: dom.window.DocumentFragment,
  document: dom.window.document,
  Element: dom.window.Element,
  Event: dom.window.Event,
  getComputedStyle: dom.window.getComputedStyle,
  HTMLElement: dom.window.HTMLElement,
  HTMLFormElement: dom.window.HTMLFormElement,
  HTMLInputElement: dom.window.HTMLInputElement,
  MutationObserver: dom.window.MutationObserver,
  Node: dom.window.Node,
  NodeFilter: dom.window.NodeFilter,
  navigator: dom.window.navigator,
  requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
  ResizeObserver: ObserverStub,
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

// React DOM checks for input events when it loads, so it loads after the DOM.
const { act, cleanup, fireEvent, render, within } =
  await import("@testing-library/react");

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  cleanup();
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
});

const { TrackNodeContent } = await import("./track-content");
const { NodeActionsProvider } = await import("./node-actions");

const noop = () => undefined;
const asyncNoop = () => Promise.resolve();
const LINK = "https://stream.example/live";
const TRACK_ID = "track-race";

type StreamCall = {
  isCurrent: () => boolean;
  finish: (failure: string | null) => void;
};

function renderBothViews() {
  const streamCalls: StreamCall[] = [];
  const actions: NodeActions = {
    fillSource: asyncNoop,
    fillStation: asyncNoop,
    fillStationFromUrl: (_nodeId, _url, isCurrent) =>
      new Promise<string | null>((finish) => {
        streamCalls.push({ finish, isCurrent: isCurrent ?? (() => true) });
      }),
    handleDeleteRadio: noop,
    handleEditRadio: noop,
    handleSaveSessionRadio: noop,
    handleToggleRadio: asyncNoop,
    inspectNode: noop,
    radios: [],
    removeNode: noop,
    revealNode: noop,
    saveDiscoveredStation: noop,
    selectDiscoveredForStation: noop,
    swapEffect: noop,
  };
  const data = {
    muted: false,
    radio: null,
    strip: DEFAULT_MEDIA_STRIP,
    volume: 1,
  };
  const store = createNodeStore(
    nodeGraphSchema.parse({
      edges: [],
      nodes: [
        { data, id: TRACK_ID, position: { x: 0, y: 0 }, type: "platform" },
        {
          data: {},
          id: "speakers",
          position: { x: 0, y: 200 },
          type: "speakers",
        },
      ],
      version: 3,
    })
  );
  function TrackView({ embedded = false }: { embedded?: boolean }) {
    const track = useSelector(store, (state) => state.graph?.nodes[0]);
    if (track?.type !== "platform") {
      throw new Error("Missing Track");
    }
    return (
      <TrackNodeContent
        data={track.data}
        id={TRACK_ID}
        showStrip={!embedded}
        store={store}
      />
    );
  }
  const client = new QueryClient({
    defaultOptions: { queries: { enabled: false, retry: false } },
  });
  const view = render(
    <QueryClientProvider client={client}>
      <NodeActionsProvider value={actions}>
        <section aria-label="Patch">
          <TrackView />
        </section>
        <section aria-label="Inspector">
          <TrackView embedded />
        </section>
      </NodeActionsProvider>
    </QueryClientProvider>
  );
  const [patch, inspector] = view.getAllByRole("region");
  if (!(patch && inspector)) {
    throw new Error("expected both views");
  }
  return { actions, client, inspector, patch, store, streamCalls, view };
}

function pasteStreamLink(view: HTMLElement) {
  const field = view.querySelector<HTMLInputElement>('input[type="search"]');
  if (!field) {
    throw new Error("missing Track search");
  }
  fireEvent.focusIn(field);
  fireEvent.change(field, { target: { value: LINK } });
  fireEvent.submit(present(field.closest("form")));
}

const PROVIDER_LABELS: Record<string, string> = {
  all: "All sources",
  local: "Station library",
  "radio-browser": "Radio Browser",
  radiogarden: "Radio Garden",
  soundcloud: "SoundCloud",
};

function selectPlatform(container: HTMLElement, provider: string) {
  const combobox = within(container).getByRole("combobox", {
    name: "Platform",
  });
  fireEvent.click(combobox);
  const label = PROVIDER_LABELS[provider] ?? provider;
  const options = document.querySelectorAll('[role="option"]');
  const option = [...options].find(
    (entry) => entry.textContent?.trim() === label
  );
  if (!option) {
    throw new Error(`missing platform option ${label}`);
  }
  fireEvent.pointerDown(option);
  fireEvent.click(option);
}

function selectedPlatformLabel(container: HTMLElement) {
  return within(container)
    .getByRole("combobox", { name: "Platform" })
    .querySelector('[data-slot="select-value"]')
    ?.textContent?.trim();
}

describe("TrackNodeContent", () => {
  test("a stream link submitted in one view yields to a newer action in the other", async () => {
    const { inspector, patch, streamCalls } = renderBothViews();

    pasteStreamLink(patch);
    const [stream] = streamCalls;
    expect(stream?.isCurrent()).toBe(true);

    // Choosing a platform in the inspector supersedes the patch's request.
    selectPlatform(inspector, "soundcloud");
    expect(stream?.isCurrent()).toBe(false);

    await act(async () => {
      stream?.finish("Couldn't load that stream");
      await Promise.resolve();
    });
    expect(patch.querySelector('[role="alert"]')).toBeNull();
  });

  test("the latest stream link still reports why it failed", async () => {
    const { patch, streamCalls } = renderBothViews();

    pasteStreamLink(patch);
    await act(async () => {
      streamCalls[0]?.finish("Couldn't load that stream");
      await Promise.resolve();
    });
    expect(patch.querySelector('[role="alert"]')?.textContent).toBe(
      "Couldn't load that stream"
    );
  });
});

test("a platform link pending in one view cannot report a stale failure after the other view starts searching", async () => {
  const loader = await import("@/lib/platform-item-loader");
  let finish: (result: {
    success: false;
    error: string;
    code: string;
  }) => void = () => undefined;
  const pending = new Promise<{ success: false; error: string; code: string }>(
    (resolve) => {
      finish = resolve;
    }
  );
  const load = spyOn(loader, "loadPlatformItem").mockImplementation(
    () => pending
  );
  try {
    const { patch, inspector } = renderBothViews();
    const input = present(
      patch.querySelector<HTMLInputElement>('input[type="search"]')
    );
    const other = present(
      inspector.querySelector<HTMLInputElement>('input[type="search"]')
    );
    fireEvent.change(input, {
      target: { value: "https://youtube.com/watch?v=dQw4w9WgXcQ" },
    });
    await act(async () => {
      fireEvent.submit(present(input.closest("form")));
      await Promise.resolve();
    });
    expect(load).toHaveBeenCalledTimes(1);
    fireEvent.change(other, { target: { value: "new search" } });
    await act(async () => {
      finish({ code: "LOAD_FAILED", error: "Old link failed", success: false });
      await jest.advanceTimersByTimeAsync(10);
    });
    expect(patch.textContent).not.toContain("Old link failed");
  } finally {
    load.mockRestore();
  }
});

test.each(["radio-browser", "radiogarden", "local"])(
  "Track %s filter syncs both views and survives stored remount",
  (provider) => {
    const { patch, inspector, store, view, client, actions } =
      renderBothViews();
    const expectedLabel = PROVIDER_LABELS[provider];
    selectPlatform(inspector, provider);
    expect(store.state.graph?.nodes[0]?.data).toMatchObject({
      searchPlatform: provider,
    });
    expect(selectedPlatformLabel(patch)).toBe(expectedLabel);
    expect(selectedPlatformLabel(inspector)).toBe(expectedLabel);
    selectPlatform(patch, "all");
    expect(selectedPlatformLabel(inspector)).toBe("All sources");
    expect(store.state.graph?.nodes[0]?.data).toMatchObject({
      searchPlatform: undefined,
    });
    selectPlatform(patch, provider);
    expect(selectedPlatformLabel(inspector)).toBe(expectedLabel);
    const saved = nodeGraphSchema.parse(
      JSON.parse(JSON.stringify(store.state.graph))
    );
    const [track] = saved.nodes;
    if (track?.type !== "platform") {
      throw new Error("Missing saved Track");
    }
    view.unmount();
    const reopened = render(
      <QueryClientProvider client={client}>
        <NodeActionsProvider value={actions}>
          <TrackNodeContent
            data={track.data}
            id={TRACK_ID}
            store={createNodeStore(saved)}
          />
        </NodeActionsProvider>
      </QueryClientProvider>
    );
    expect(selectedPlatformLabel(reopened.container)).toBe(expectedLabel);
  }
);
