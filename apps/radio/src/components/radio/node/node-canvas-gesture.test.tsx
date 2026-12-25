/** biome-ignore-all lint/performance/noJsxPropsBind: test harnesses pass inline handlers */
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
// @ts-expect-error jsdom types are not installed in this workspace.
import { JSDOM } from "jsdom";

import { createNodeEffectConfig } from "@/lib/node-graph/catalogue";
import {
  loadNodeGraph,
  nodeStore,
  setNodeSelection,
  undoNodeGraph,
} from "@/lib/node-graph/node-store";
import { nodeGraphSchema } from "@/lib/node-graph/schema";
import { AUDIO_IN_HANDLE, AUDIO_OUT_HANDLE } from "@/lib/node-graph/templates";

import { clearConnectionHints, startConnectionHints } from "./connection-hints";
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
        {
          contentRect: target.getBoundingClientRect(),
          target,
        } as ResizeObserverEntry,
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
const asyncNoop = async () => undefined;
const actions: NodeActions = {
  fillSource: asyncNoop,
  fillStation: asyncNoop,
  fillStationFromUrl: async () => null,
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

async function renderCanvas(
  props: Partial<React.ComponentProps<typeof NodeCanvas>> = {}
) {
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
        data: { effect: createNodeEffectConfig("delay", "delay") },
        id: "delay",
        position: { x: 304, y: 300 },
        type: "delay",
      },
    ],
    version: 2,
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  loadNodeGraph(graph);
  const client = new QueryClient({
    defaultOptions: { queries: { enabled: false, retry: false } },
  });
  const view = render(
    <QueryClientProvider client={client}>
      <NodeActionsProvider value={actions}>
        <NodeCanvas
          fitRequest={0}
          onOpenConnect={noop}
          onOpenPalette={noop}
          reveal={null}
          {...props}
        />
      </NodeActionsProvider>
    </QueryClientProvider>
  );
  await waitFor(() =>
    expect(view.container.querySelector(".react-flow__edge")).toBeTruthy()
  );
  const edge = view.container.querySelector(".react-flow__edge") as HTMLElement;
  const node = view.getByTestId("rf__node-delay");
  Object.defineProperty(document, "elementsFromPoint", {
    configurable: true,
    value: () => [edge],
  });
  return { edge, graph, node, view };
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
      ["station", "delay"],
      ["delay", "speakers"],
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

describe("by finger on a phone", () => {
  const { matchMedia } = dom.window;
  let pointer = "coarse";
  beforeEach(() => {
    pointer = "coarse";
    dom.window.matchMedia = (query: string) => ({
      addEventListener: noop,
      matches: query === `(pointer: ${pointer})`,
      removeEventListener: noop,
    });
  });
  afterEach(() => {
    dom.window.matchMedia = matchMedia;
  });

  const at = (id: string) =>
    nodeStore.state.graph?.nodes.find((node) => node.id === id)?.position;
  const transform = () =>
    document.querySelector<HTMLElement>(".react-flow__viewport")?.style
      .transform;
  const cables = () =>
    nodeStore.state.graph?.edges.map(({ source, target }) => [source, target]);
  const portOf = (id: string, handle: string) => {
    const port = document.querySelector<HTMLElement>(
      `[data-nodeid="${id}"][data-handleid="${handle}"]`
    );
    if (!port) {
      throw new Error(`no port ${handle} on ${id}`);
    }
    return port;
  };
  const put = (node: HTMLElement) => {
    const start = touch(node, 1, 300);
    fireEvent.touchStart(node, { changedTouches: [start], touches: [start] });
  };
  const drag = (node: HTMLElement, x: number) => {
    const moved = touch(node, 1, x);
    fireEvent.touchMove(node, { changedTouches: [moved], touches: [moved] });
    return moved;
  };
  const held = (node: HTMLElement) =>
    waitFor(() => expect(node.hasAttribute("data-picked-up")).toBe(true));

  test("a finger that moves over a node pans; no node moves", async () => {
    const { graph, node } = await renderCanvas({ isPhone: true });
    const before = transform();
    put(node);
    drag(node, 320);
    // Resting later doesn't pick the node up any more.
    await act(() => Bun.sleep(350));
    expect(node.hasAttribute("data-picked-up")).toBe(false);
    release(node, drag(node, 360));

    expect(transform()).not.toBe(before);
    expect(nodeStore.state.graph?.nodes).toEqual(graph.nodes);
  });

  test("held first, the node moves instead, and the column is the person's from then on", async () => {
    const { node, view } = await renderCanvas({ isPhone: true });
    Object.defineProperty(document, "elementsFromPoint", {
      configurable: true,
      value: () => [],
    });
    const before = transform();
    put(node);
    await held(node);
    drag(node, 340);
    expect(
      fireEvent.touchEnd(node, {
        changedTouches: [touch(node, 1, 380)],
        touches: [],
      })
    ).toBe(false);

    expect(transform()).toBe(before);
    expect(at("delay")?.x).toBeGreaterThan(40);
    // The others keep the places they had in the column.
    expect(at("speakers")).toEqual({ x: 0, y: 0 });
    expect(at("station")?.x).toBe(0);
    expect(node.hasAttribute("data-picked-up")).toBe(false);
    expect(
      view.getByRole("button", { name: "Show the whole patch" })
    ).toBeTruthy();
    act(() => expect(undoNodeGraph()).toBe(true));
    expect(at("delay")).toEqual({ x: 304, y: 300 });
  });

  test("a second finger puts a held node back", async () => {
    const { graph, node } = await renderCanvas({ isPhone: true });
    const place = node.style.transform;
    put(node);
    await held(node);
    const first = drag(node, 360);
    expect(node.style.transform).not.toBe(place);
    const second = touch(node, 2, 450);
    fireEvent.touchStart(node, {
      changedTouches: [second],
      touches: [first, second],
    });
    fireEvent.touchEnd(node, { changedTouches: [first], touches: [second] });
    expect(nodeStore.state.graph?.nodes).toEqual(graph.nodes);
    expect(node.style.transform).toBe(place);
  });

  test("a held node let go on a cable goes into it, and the column stays", async () => {
    const { edge, graph, node } = await renderCanvas({ isPhone: true });
    put(node);
    await held(node);
    drag(node, 320);
    drag(node, 340);
    expect(edge.classList.contains("node-edge-insert")).toBe(true);
    release(node, touch(node, 1, 340));

    expect(cables()).toEqual([
      ["station", "delay"],
      ["delay", "speakers"],
    ]);
    expect(nodeStore.state.graph?.nodes).toEqual(graph.nodes);
  });

  test("a port tapped, then a node anywhere: the cable, and no drawer", async () => {
    const inspectNode = mock(noop);
    const { node, view } = await renderCanvas({ isPhone: true });
    fireEvent.click(portOf("station", AUDIO_OUT_HANDLE));
    fireEvent.click(view.getByRole("button", { name: "Settings of Delay" }));
    expect(cables()).toEqual([
      ["station", "speakers"],
      ["station", "delay"],
    ]);

    expect(document.querySelector(".clickconnecting")).toBeNull();
    // Nothing is started any more: the same tap opens the drawer now.
    actions.inspectNode = inspectNode;
    fireEvent.click(node.querySelector("button") as HTMLElement);
    expect(inspectNode).toHaveBeenCalledWith("delay");
    actions.inspectNode = noop;
  });

  test("only ports in use are drawn until a cable could go into another", async () => {
    const { graph } = await renderCanvas({ isPhone: true });
    const parameter = () =>
      document.querySelector('[data-nodeid="delay"][data-kind="control"]');
    expect(parameter()).toBeNull();
    const lfo = { data: {}, id: "lfo", position: { x: 0, y: 0 }, type: "lfo" };
    act(() =>
      startConnectionHints(
        nodeGraphSchema.parse({ ...graph, nodes: [...graph.nodes, lfo] }),
        { handle: "out:control:main", node: "lfo", type: "source" }
      )
    );
    expect(parameter()).toBeTruthy();
    act(() => {
      clearConnectionHints();
    });
    expect(parameter()).toBeNull();
  });

  test("a cable tapped is unplugged, or takes an effect", async () => {
    const onOpenPalette = mock(noop);
    const { view } = await renderCanvas({ isPhone: true, onOpenPalette });
    act(() => setNodeSelection({ edges: ["station->speakers"], nodes: [] }));
    fireEvent.click(view.getByRole("button", { name: "Add into cable" }));
    expect(onOpenPalette).toHaveBeenCalledWith({ into: "station->speakers" });
    fireEvent.click(view.getByRole("button", { name: "Unplug cable" }));
    expect(cables()).toEqual([]);
    expect(view.queryByRole("button", { name: "Unplug cable" })).toBeNull();
  });

  test("in a narrow window with a mouse an arrow key moves a node by as much as one sees", async () => {
    pointer = "fine";
    const { node } = await renderCanvas({ isPhone: true });
    act(() => setNodeSelection({ edges: [], nodes: ["delay"] }));
    fireEvent.keyDown(node, { key: "ArrowRight" });
    expect(at("delay")?.x).toBe(5);
    // The column's other nodes stay where one saw them.
    expect(at("speakers")).toEqual({ x: 0, y: 0 });
  });
});
