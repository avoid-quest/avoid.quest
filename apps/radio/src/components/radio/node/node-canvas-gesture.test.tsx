/** biome-ignore-all lint/performance/noJsxPropsBind: test harnesses pass inline handlers */
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  mock,
  test,
} from "bun:test";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { JSDOM } from "jsdom";

import { createNodeEffectConfig } from "@/lib/node-graph/catalogue";
import {
  loadNodeGraph,
  nodeStore,
  undoNodeGraph,
} from "@/lib/node-graph/node-store";
import { nodeGraphSchema } from "@/lib/node-graph/schema";
import { AUDIO_IN_HANDLE, AUDIO_OUT_HANDLE } from "@/lib/node-graph/templates";
import { present, standIn } from "@/lib/test-values";

import type { NodeActions } from "./node-actions";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://radio.test",
});

class ResizeObserverStub {
  private readonly callback: ResizeObserverCallback;

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
  }

  observe(target: Element) {
    this.callback(
      [
        standIn<ResizeObserverEntry>({
          contentRect: target.getBoundingClientRect(),
          target,
        }),
      ],
      this
    );
  }

  disconnect() {
    // Fixed dimensions replace JSDOM's missing layout.
  }

  unobserve() {
    // Fixed dimensions replace JSDOM's missing layout.
  }
}

class MatrixStub {
  readonly m22 = 1;
}

Object.defineProperty(dom.window, "DOMMatrixReadOnly", { value: MatrixStub });
Object.defineProperty(dom.window.navigator, "maxTouchPoints", { value: 2 });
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
  MouseEvent: dom.window.MouseEvent,
  MutationObserver: dom.window.MutationObserver,
  Node: dom.window.Node,
  NodeFilter: dom.window.NodeFilter,
  navigator: dom.window.navigator,
  ResizeObserver: ResizeObserverStub,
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

for (const [key, value] of Object.entries({
  offsetHeight: 160,
  offsetWidth: 240,
})) {
  Object.defineProperty(dom.window.HTMLElement.prototype, key, {
    configurable: true,
    get: () => value,
  });
}
dom.window.HTMLElement.prototype.getBoundingClientRect = () => ({
  bottom: 600,
  height: 600,
  left: 0,
  right: 1000,
  toJSON: () => undefined,
  top: 0,
  width: 1000,
  x: 0,
  y: 0,
});

const { act, cleanup, fireEvent, render, waitFor } =
  await import("@testing-library/react");
let NodeCanvas: (typeof import("./node-canvas"))["default"];
let NodeActionsProvider: (typeof import("./node-actions"))["NodeActionsProvider"];
beforeAll(async () => {
  ({ default: NodeCanvas } = await import("./node-canvas"));
  ({ NodeActionsProvider } = await import("./node-actions"));
});
afterEach(() => {
  cleanup();
  loadNodeGraph(null);
});

const noop = () => undefined;
const asyncNoop = () => Promise.resolve();
const actions: NodeActions = {
  fillSource: asyncNoop,
  fillStation: asyncNoop,
  fillStationFromUrl: () => Promise.resolve(null),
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

async function renderCanvas() {
  const graph = nodeGraphSchema.parse({
    edges: [
      {
        id: "station->speakers",
        source: "station",
        sourceHandle: AUDIO_OUT_HANDLE,
        target: "speakers",
        targetHandle: AUDIO_IN_HANDLE,
      },
    ],
    nodes: [
      {
        data: { radio: null },
        id: "station",
        position: { x: 0, y: 0 },
        type: "station",
      },
      {
        data: {},
        id: "speakers",
        position: { x: 600, y: 0 },
        type: "speakers",
      },
      {
        data: { effect: createNodeEffectConfig("Delay", "Delay") },
        id: "Delay",
        position: { x: 300, y: 300 },
        type: "Delay",
      },
    ],
    version: 3,
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  loadNodeGraph(graph);
  const onOpenPalette = mock(noop);
  const client = new QueryClient({
    defaultOptions: { queries: { enabled: false, retry: false } },
  });
  const view = render(
    <QueryClientProvider client={client}>
      <NodeActionsProvider value={actions}>
        <NodeCanvas
          fitRequest={0}
          onOpenConnect={noop}
          onOpenPalette={onOpenPalette}
          reveal={null}
        />
      </NodeActionsProvider>
    </QueryClientProvider>
  );
  await waitFor(() =>
    expect(view.container.querySelector(".react-flow__edge")).toBeTruthy()
  );
  const edge = present(
    view.container.querySelector<HTMLElement>(".react-flow__edge")
  );
  const node = view.getByTestId("rf__node-Delay");
  // The cable runs everywhere: JSDOM draws nothing.
  Object.defineProperty(dom.window.SVGElement.prototype, "isPointInStroke", {
    configurable: true,
    value: () => true,
  });
  return { edge, graph, node, onOpenPalette, view };
}

function touch(node: HTMLElement, identifier: number, clientX: number) {
  return {
    clientX,
    clientY: 300,
    identifier,
    pageX: clientX,
    pageY: 300,
    target: node,
  };
}

function dragOverCable(node: HTMLElement) {
  const start = touch(node, 1, 300);
  fireEvent.touchStart(node, { changedTouches: [start], touches: [start] });
  const moved = touch(node, 1, 320);
  fireEvent.touchMove(node, { changedTouches: [moved], touches: [moved] });
  const aimed = touch(node, 1, 340);
  fireEvent.touchMove(node, { changedTouches: [aimed], touches: [aimed] });
  return aimed;
}

function release(node: HTMLElement, point: ReturnType<typeof touch>) {
  fireEvent.touchEnd(node, { changedTouches: [point], touches: [] });
}

describe("a finger on the canvas", () => {
  beforeAll(() => {
    Object.defineProperty(dom.window, "matchMedia", {
      configurable: true,
      value: (media: string) => ({
        addEventListener: noop,
        matches: media === "(pointer: coarse)",
        removeEventListener: noop,
      }),
    });
  });
  afterAll(() => {
    Reflect.deleteProperty(dom.window, "matchMedia");
  });

  const shift = (view: HTMLElement) =>
    present(view.querySelector<HTMLElement>(".react-flow__viewport")).style
      .transform;
  const slide = (from: HTMLElement) => {
    dragOverCable(from);
    release(from, touch(from, 1, 340));
  };

  test("pans from a node, and moves the one that was tapped first", async () => {
    const { graph, node, view } = await renderCanvas();
    const place = () =>
      nodeStore.state.graph?.nodes.find(({ id }) => id === "Delay")?.position;
    const before = shift(view.container);
    slide(node);
    expect(shift(view.container)).not.toBe(before);
    expect(nodeStore.state.graph?.nodes).toEqual(graph.nodes);

    fireEvent.click(node);
    const panned = shift(view.container);
    dragOverCable(node);
    expect(shift(view.container)).toBe(panned);
    release(node, touch(node, 1, 340));
    expect(place()).not.toEqual({ x: 300, y: 300 });
  });

  test("pans from a node whose control it used, or that it came close to", async () => {
    const { graph, node, view } = await renderCanvas();
    const control = present(node.querySelector("button"));
    const places = (nodes = nodeStore.state.graph?.nodes) =>
      nodes?.map(({ position }) => position);
    const pansOnly = () => {
      const before = shift(view.container);
      slide(node);
      expect(shift(view.container)).not.toBe(before);
      expect(places()).toEqual(places(graph.nodes));
    };
    fireEvent.click(control);
    // The panel beside the canvas shows it all the same.
    expect(nodeStore.state.selection.nodes).toEqual(["Delay"]);
    pansOnly();

    fireEvent.click(node);
    expect(node.classList.contains("draggable")).toBe(true);
    // Its menu opens elsewhere on the page, and React still calls that a click on the node.
    fireEvent.click(
      present(node.querySelector<HTMLElement>("button[aria-haspopup='menu']"))
    );
    fireEvent.click(await view.findByRole("menu"));
    expect(node.classList.contains("draggable")).toBe(false);

    fireEvent.click(node);
    expect(node.classList.contains("draggable")).toBe(true);
    fireEvent.doubleClick(node);
    pansOnly();
  });

  test("takes the cable that it taps, through which it would pan", async () => {
    const { view } = await renderCanvas();
    const pane = view.container.querySelector(".react-flow__pane");
    fireEvent.click(present(pane));
    expect(nodeStore.state.selection.edges).toEqual(["station->speakers"]);
  });

  test("may slip a little on a node or a port, and it is still a tap", async () => {
    const { graph, node, view } = await renderCanvas();
    const lit = () =>
      view.container.querySelectorAll(".node-port-accept").length;
    const slip = (on: HTMLElement) => {
      const start = touch(on, 1, 300);
      fireEvent.touchStart(on, { changedTouches: [start], touches: [start] });
      for (const x of [302, 304]) {
        const slipped = touch(on, 1, x);
        fireEvent.touchMove(on, {
          changedTouches: [slipped],
          touches: [slipped],
        });
      }
      expect(lit()).toBe(0);
      release(on, touch(on, 1, 304));
      fireEvent.click(on);
    };
    fireEvent.click(node);
    slip(node);
    expect(nodeStore.state.graph?.nodes).toEqual(graph.nodes);

    slip(
      present(
        view.container.querySelector<HTMLElement>(
          '[data-nodeid="station"].source'
        )
      )
    );
    expect(lit()).toBeGreaterThan(0);
  });

  test("lets a cable go beside a port without opening the palette", async () => {
    const { onOpenPalette, view } = await renderCanvas();
    const pane = view.container.querySelector(".react-flow__pane");
    Object.defineProperty(document, "elementFromPoint", {
      configurable: true,
      value: () => pane,
    });
    const port = present(
      view.container.querySelector<HTMLElement>(
        '[data-nodeid="station"].source'
      )
    );
    slide(port);
    expect(onOpenPalette).not.toHaveBeenCalled();

    // A mouse means it.
    fireEvent.mouseDown(port, { button: 0, clientX: 0, clientY: 0 });
    fireEvent.mouseMove(document, { clientX: 900, clientY: 500 });
    fireEvent.mouseUp(document, { clientX: 900, clientY: 500 });
    expect(onOpenPalette).toHaveBeenCalledTimes(1);
  });
});

describe("canvas drag insertion", () => {
  test("a second touch cancels the aimed insertion before React Flow's aborted drop", async () => {
    const { edge, node } = await renderCanvas();
    const first = dragOverCable(node);
    expect(edge.classList.contains("node-edge-insert")).toBe(true);
    const second = touch(node, 2, 450);
    fireEvent.touchStart(node, {
      changedTouches: [second],
      touches: [first, second],
    });
    fireEvent.touchMove(node, {
      changedTouches: [first, second],
      touches: [first, second],
    });
    expect(edge.classList.contains("node-edge-insert")).toBe(false);
    fireEvent.touchEnd(node, {
      changedTouches: [first],
      touches: [second],
    });
    release(node, second);
    expect(nodeStore.state.graph?.edges.map((entry) => entry.id)).toEqual([
      "station->speakers",
    ]);

    // A fresh single-touch drag can still insert; no canceled target survives.
    const next = dragOverCable(node);
    expect(edge.classList.contains("node-edge-insert")).toBe(true);
    release(node, next);
    expect(
      nodeStore.state.graph?.edges.map((entry) => [entry.source, entry.target])
    ).toEqual([
      ["station", "Delay"],
      ["Delay", "speakers"],
    ]);
  });

  test.each(["pointerCancel", "lostPointerCapture", "touchCancel"] as const)(
    "%s cancels the current target and cannot re-arm it during that gesture",
    async (event) => {
      const { edge, node } = await renderCanvas();
      const point = dragOverCable(node);
      expect(edge.classList.contains("node-edge-insert")).toBe(true);
      if (event === "lostPointerCapture") {
        fireEvent(
          node,
          new dom.window.MouseEvent("lostpointercapture", {
            bubbles: true,
            buttons: 1,
          })
        );
      } else {
        fireEvent[event](node, { changedTouches: [point], touches: [] });
      }
      expect(edge.classList.contains("node-edge-insert")).toBe(false);
      const later = touch(node, 1, 380);
      fireEvent.touchMove(node, { changedTouches: [later], touches: [later] });
      release(node, later);
      expect(nodeStore.state.graph?.edges.map((entry) => entry.id)).toEqual([
        "station->speakers",
      ]);
    }
  );

  test("a genuine drop inserts and moves the loose node in one undo step", async () => {
    const { graph, node } = await renderCanvas();
    const point = dragOverCable(node);
    // Browsers implicitly release touch capture after pointerup. This is a
    // completed gesture, so the following touchend must still insert.
    fireEvent(
      node,
      new dom.window.MouseEvent("lostpointercapture", {
        bubbles: true,
        buttons: 0,
      })
    );
    release(node, point);
    expect(nodeStore.state.graph?.edges).toHaveLength(2);
    expect(nodeStore.state.history.past).toHaveLength(1);
    act(() => expect(undoNodeGraph()).toBe(true));
    // The canvas's own fit persists its viewport outside undo.
    expect({ ...nodeStore.state.graph, viewport: graph.viewport }).toEqual(
      graph
    );
  });
});
