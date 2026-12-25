/** biome-ignore-all lint/performance/noJsxPropsBind: test harnesses pass inline handlers */
import {
  afterEach,
  beforeAll,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";

import { useStore } from "@tanstack/react-store";
// @ts-expect-error jsdom types are not installed in this workspace.
import { JSDOM } from "jsdom";
import { Profiler } from "react";

import type { NodeStore } from "@/lib/node-graph/node-store";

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

/** A viewport `width` px wide, as useIsMobile reads it. */
function setViewportWidth(width: number) {
  Object.defineProperty(dom.window, "innerWidth", {
    configurable: true,
    value: width,
  });
}

Object.defineProperty(dom.window, "matchMedia", {
  configurable: true,
  value: (query: string) => ({
    addEventListener: () => undefined,
    addListener: () => undefined,
    matches: query.includes("768") ? dom.window.innerWidth < 768 : false,
    media: query,
    removeEventListener: () => undefined,
    removeListener: () => undefined,
  }),
});

// JSDOM has no canvas; the Compressor's curve draws nothing.
Object.defineProperty(dom.window.HTMLCanvasElement.prototype, "getContext", {
  configurable: true,
  value: () => null,
});

for (const [key, value] of Object.entries({
  AudioContext: dom.window.AudioContext,
  CustomEvent: dom.window.CustomEvent,
  cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
  DocumentFragment: dom.window.DocumentFragment,
  document: dom.window.document,
  Element: dom.window.Element,
  fetch: () => Promise.reject(new Error("offline")),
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
const { act, cleanup, fireEvent, render, within } =
  await import("@testing-library/react");
const { QueryClient, QueryClientProvider } =
  await import("@tanstack/react-query");

// Radix Select measures and scrolls, which JSDOM does not do.
Object.defineProperty(dom.window.HTMLElement.prototype, "scrollIntoView", {
  configurable: true,
  value: () => undefined,
});

type InspectorModule = typeof import("./node-inspector");
let NodeInspector: InspectorModule["NodeInspector"];
let isInspectable: InspectorModule["isInspectable"];
let useNodeInspector: InspectorModule["useNodeInspector"];
let NodeRack: (typeof import("./node-rack"))["NodeRack"];
let StepsEditor: (typeof import("./modulation-editors"))["StepsEditor"];
let ModulationCableControls: (typeof import("./modulation-cables"))["ModulationCableControls"];
let unappliedModulation: (typeof import("@/lib/node-graph/modulation-runtime"))["unappliedModulation"];
let CurveEditor: (typeof import("./modulation-editors"))["CurveEditor"];
let NodeActionsProvider: (typeof import("./node-actions"))["NodeActionsProvider"];
let useIsMobile: (typeof import("@avoid.quest/ui"))["useIsMobile"];
let nodeStoreModule: typeof import("@/lib/node-graph/node-store");
let nodeGraphSchema: (typeof import("@/lib/node-graph/schema"))["nodeGraphSchema"];
let createNodeEffectConfig: (typeof import("@/lib/node-graph/catalogue"))["createNodeEffectConfig"];
let templates: typeof import("@/lib/node-graph/templates");
let EFFECT_LAYOUTS: (typeof import("@/components/audio/effect-params/effect-layouts"))["EFFECT_LAYOUTS"];
let getEffectParamDefs: (typeof import("@/lib/audio/dsp/effects/schema"))["getEffectParamDefs"];

beforeAll(async () => {
  ({ NodeInspector, isInspectable, useNodeInspector } =
    await import("./node-inspector"));
  ({ NodeRack } = await import("./node-rack"));
  ({ StepsEditor, CurveEditor } = await import("./modulation-editors"));
  ({ ModulationCableControls } = await import("./modulation-cables"));
  ({ unappliedModulation } =
    await import("@/lib/node-graph/modulation-runtime"));
  ({ NodeActionsProvider } = await import("./node-actions"));
  ({ useIsMobile } = await import("@avoid.quest/ui"));
  nodeStoreModule = await import("@/lib/node-graph/node-store");
  ({ nodeGraphSchema } = await import("@/lib/node-graph/schema"));
  ({ createNodeEffectConfig } = await import("@/lib/node-graph/catalogue"));
  templates = await import("@/lib/node-graph/templates");
  ({ EFFECT_LAYOUTS } =
    await import("@/components/audio/effect-params/effect-layouts"));
  ({ getEffectParamDefs } = await import("@/lib/audio/dsp/effects/schema"));
});

afterEach(() => {
  cleanup();
  setViewportWidth(1024);
});

const noop = () => undefined;
const asyncNoop = async () => undefined;
const position = { x: 0, y: 0 };
const REPICK_FILE = /Lost\.wav.*Pick the file again/;

describe("modulation cable availability", () => {
  test("the parameter selector prevents duplicate assignments and releases removed choices", async () => {
    const graph = nodeGraphSchema.parse({
      edges: [
        {
          id: "cutoff",
          source: "macro",
          sourceHandle: "out:control:main",
          target: "filter",
          targetHandle: "in:control:parameter",
        },
        {
          id: "resonance",
          parameter: "Q",
          source: "macro",
          sourceHandle: "out:control:main",
          target: "filter",
          targetHandle: "in:control:parameter",
        },
      ],
      nodes: [
        { id: "macro", position, type: "macro" },
        { data: {}, id: "filter", position, type: "filter" },
        { id: "out", position, type: "speakers" },
      ],
      version: 2,
    });
    const store = nodeStoreModule.createNodeStore(graph);
    const view = render(
      <ModulationCableControls edgeId="resonance" store={store} />
    );
    const trigger = view.getByRole("combobox", {
      name: "Modulation target parameter",
    });
    fireEvent.click(trigger);
    const cutoff = await view.findByRole("option", { name: "Cutoff" });
    expect(cutoff.getAttribute("aria-disabled")).toBe("true");
    expect(
      view
        .getByRole("option", { name: "Resonance" })
        .getAttribute("aria-disabled")
    ).not.toBe("true");
    fireEvent.click(cutoff);
    expect(store.state.graph).toEqual(graph);
    fireEvent.keyDown(cutoff, { key: "Escape" });
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    act(() =>
      nodeStoreModule.commitNodeGraph(
        (current) => ({
          ...current,
          edges: current.edges.filter((edge) => edge.id !== "cutoff"),
        }),
        store,
        "snapshot"
      )
    );
    fireEvent.click(trigger);
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    const freed = await view.findByRole("option", { name: "Cutoff" });
    expect(freed.getAttribute("aria-disabled")).not.toBe("true");
    fireEvent.pointerDown(freed);
    fireEvent.click(freed);
    expect(store.state.graph?.edges[0]?.parameter).toBe("frequency");
    expect(
      (await import("@/lib/node-graph/validate")).validate(
        store.state.graph ?? graph
      )
    ).toEqual([]);
    act(() => nodeStoreModule.undoNodeGraph(store));
    expect(store.state.graph?.edges[0]?.parameter).toBe("Q");
  });

  test.each([
    ["Not applied.", "Nothing plays through it yet", false],
    ["Not applied.", "openDAW has no control for this here", false],
    ["Partly applied.", "Nothing plays through it yet", true],
    [null, null, false],
  ] as const)("a cable's controls say %s why: %s", (state, why, partly) => {
    const graph = nodeGraphSchema.parse({
      edges: [
        {
          depth: 0.25,
          id: "control",
          parameter: "pan",
          source: "macro",
          sourceHandle: "out:control:control",
          target: "pan",
          targetHandle: "in:control:parameter",
        },
      ],
      nodes: [
        { data: {}, id: "macro", position, type: "macro" },
        { data: {}, id: "pan", position, type: "pan" },
        { data: {}, id: "out", position, type: "speakers" },
      ],
      version: 2,
    });
    unappliedModulation.setState(() => ({
      ...(why && { control: { partly, why } }),
    }));
    try {
      const view = render(
        <ModulationCableControls
          edgeId="control"
          store={nodeStoreModule.createNodeStore(graph)}
        />
      );
      expect(
        view.queryByText(state ?? "Not applied.")?.parentElement?.textContent ??
          null
      ).toBe(why && `${state} ${why}.`);
    } finally {
      act(() => unappliedModulation.setState(() => ({})));
    }
  });
});

describe("modulation pattern editors", () => {
  test("the hold control follows added and removed envelope stages", async () => {
    const { ModulationControls } = await import("./control-node");
    const points = Array.from({ length: 10 }, (_, index) => ({
      bend: 0,
      time: index / 9,
      value: index / 9,
    }));
    const graph = nodeGraphSchema.parse({
      edges: [],
      nodes: [
        { data: { points }, id: "env", position, type: "multiEnvelope" },
        { data: {}, id: "speakers", position, type: "speakers" },
      ],
      version: 2,
    });
    const store = nodeStoreModule.createNodeStore(graph);
    const node = graph.nodes.find((entry) => entry.type === "multiEnvelope");
    if (node?.type !== "multiEnvelope") {
      throw new Error("Missing envelope");
    }
    const view = render(<ModulationControls node={node} store={store} />);
    const hold = view.getByRole("slider", {
      name: "Multi-stage envelope hold point",
    });
    expect(hold.getAttribute("aria-valuemax")).toBe("8");
    fireEvent.keyDown(hold, { key: "End" });
    const edited = store.state.graph?.nodes.find((entry) => entry.id === "env");
    expect(edited?.data).toMatchObject({ sustainPoint: 8 });
    if (edited?.type !== "multiEnvelope") {
      throw new Error("Missing edited envelope");
    }
    view.rerender(<ModulationControls node={edited} store={store} />);
    const curve = view.getByRole("img", {
      name: "Envelope curve; edit point values below",
    });
    Object.defineProperty(curve, "setPointerCapture", { value: noop });
    const heldPoint = curve.querySelector('[data-point="8"]');
    if (!heldPoint) {
      throw new Error("Missing held point");
    }
    fireEvent.pointerDown(heldPoint, { pointerId: 1 });
    fireEvent.click(view.getByRole("button", { name: "Remove point" }));
    const shortened = store.state.graph?.nodes.find(
      (entry) => entry.id === "env"
    );
    expect(shortened?.data).toMatchObject({ sustainPoint: 7 });
    if (shortened?.type !== "multiEnvelope") {
      throw new Error("Missing shortened envelope");
    }
    expect(shortened.data.points).toHaveLength(9);
    view.rerender(<ModulationControls node={shortened} store={store} />);
    expect(hold.getAttribute("aria-valuemax")).toBe("7");
  });

  test("a curve can add points past sixteen", () => {
    const points = Array.from({ length: 16 }, (_, index) => ({
      bend: 0,
      time: index / 15,
      value: index / 15,
    }));
    const onChange = mock((_points: typeof points) => undefined);
    const view = render(<CurveEditor onChange={onChange} points={points} />);
    fireEvent.click(view.getByRole("button", { name: "Add point" }));
    const added = onChange.mock.calls[0]?.[0];
    expect(added).toHaveLength(17);
    expect(
      nodeGraphSchema.safeParse({
        edges: [],
        nodes: [
          { data: { points: added }, id: "curve", position, type: "curve" },
          { data: {}, id: "speakers", position, type: "speakers" },
        ],
        version: 2,
      }).success
    ).toBe(true);
  });

  test("dragging between close curve neighbors preserves a valid editable point", () => {
    const points = [0, 0.5, 0.5005, 0.501, 1].map((time) => ({
      bend: 0,
      time,
      value: 0.5,
    }));
    const onChange = mock((_points: typeof points) => undefined);
    const view = render(<CurveEditor onChange={onChange} points={points} />);
    const curve = view.getByRole("img", {
      name: "Envelope curve; edit point values below",
    });
    Object.defineProperty(curve, "setPointerCapture", { value: noop });
    Object.defineProperty(curve, "getBoundingClientRect", {
      value: () => ({ height: 100, left: 0, top: 0, width: 288 }),
    });
    const selected = curve.querySelector('[data-point="2"]');
    if (!selected) {
      throw new Error("Missing curve point");
    }
    fireEvent.pointerDown(selected, { pointerId: 1 });
    fireEvent(
      curve,
      new dom.window.MouseEvent("pointermove", {
        bubbles: true,
        clientX: 0,
        clientY: 0,
      })
    );
    const edited = onChange.mock.calls[0]?.[0];
    expect(edited?.[2]?.time).toBeGreaterThan(0.5);
    expect(edited?.[2]?.time).toBeLessThan(0.501);
    expect(edited?.[2]?.value).toBe(1);
    expect(
      nodeGraphSchema.safeParse({
        edges: [],
        nodes: [
          { data: { points: edited }, id: "curve", position, type: "curve" },
          { data: {}, id: "speakers", position, type: "speakers" },
        ],
        version: 2,
      }).success
    ).toBe(true);
  });
  test("clearing or entering an invalid count preserves every authored step", () => {
    const onChange = mock((_values: number[]) => undefined);
    const values = [0.2, 0.8, 0.4, 0.9];
    const view = render(<StepsEditor onChange={onChange} values={values} />);
    const count = view.getByRole("spinbutton", { name: "Step count" });
    for (const value of ["", "not-a-number", "Infinity"]) {
      fireEvent.focusIn(count);
      fireEvent.change(count, { target: { value } });
      fireEvent.keyUp(count, { key: "Backspace" });
      fireEvent.blur(count);
    }
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(count, { target: { value: "6" } });
    fireEvent.keyUp(count, { key: "6" });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.blur(count);
    expect(onChange).toHaveBeenCalledWith([...values, 0, 0]);
  });

  test.each(["blur", "Enter"])(
    "typing a larger step count preserves the pattern until %s",
    (commit) => {
      const values = [0, 1, 0.25, 0.75, 0, 1, 0.25, 0.75];
      const onChange = mock((_values: number[]) => undefined);
      const view = render(<StepsEditor onChange={onChange} values={values} />);
      const count = view.getByRole("spinbutton", { name: "Step count" });
      fireEvent.change(count, { target: { value: "1" } });
      fireEvent.change(count, { target: { value: "16" } });
      expect(onChange).not.toHaveBeenCalled();
      if (commit === "blur") {
        fireEvent.blur(count);
      } else {
        fireEvent.keyDown(count, { key: "Enter" });
      }
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledWith([
        ...values,
        ...Array.from({ length: 8 }, () => 0),
      ]);
      fireEvent.blur(count);
      expect(onChange).toHaveBeenCalledTimes(1);
    }
  );

  test("Escape and external pattern edits discard a pending step count", () => {
    const onChange = mock((_values: number[]) => undefined);
    const values = [0.2, 0.8, 0.4, 0.9];
    const view = render(<StepsEditor onChange={onChange} values={values} />);
    const count = view.getByRole("spinbutton", { name: "Step count" });
    fireEvent.change(count, { target: { value: "16" } });
    fireEvent.keyDown(count, { key: "Escape" });
    expect((count as HTMLInputElement).value).toBe("4");
    fireEvent.blur(count);
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(count, { target: { value: "16" } });
    view.rerender(<StepsEditor onChange={onChange} values={[0.9, 0.1]} />);
    expect((count as HTMLInputElement).value).toBe("2");
    fireEvent.blur(count);
    expect(onChange).not.toHaveBeenCalled();
  });

  test("only points with an outgoing segment expose a Bend control", () => {
    const onChange = mock(() => undefined);
    const points = [
      { bend: 0.4, time: 0, value: 0 },
      { bend: 0, time: 1, value: 1 },
    ];
    const view = render(<CurveEditor onChange={onChange} points={points} />);
    expect(view.getByRole("slider", { name: "Point bend" })).toBeTruthy();
    const curve = view.getByRole("img", {
      name: "Envelope curve; edit point values below",
    });
    Object.defineProperty(curve, "setPointerCapture", { value: noop });
    const finalPoint = curve.querySelector('[data-point="1"]');
    if (!finalPoint) {
      throw new Error("Missing final curve point");
    }
    fireEvent.pointerDown(finalPoint, { pointerId: 1 });
    expect(view.queryByRole("slider", { name: "Point bend" })).toBeNull();
    expect(view.getByRole("slider", { name: "Point value" })).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
  });
});

/** KEXP through a Compressor and a Filter to Speakers. */
function createStore(): NodeStore {
  const { AUDIO_IN_HANDLE, AUDIO_OUT_HANDLE, SPEAKERS_NODE_ID } = templates;
  const cable = (source: string, target: string) => ({
    id: `${source}->${target}`,
    source,
    sourceHandle: AUDIO_OUT_HANDLE,
    target,
    targetHandle: AUDIO_IN_HANDLE,
  });
  return nodeStoreModule.createNodeStore(
    nodeGraphSchema.parse({
      edges: [
        cable("kexp", "lp"),
        cable("lp", "comp"),
        cable("comp", SPEAKERS_NODE_ID),
      ],
      nodes: [
        {
          data: {
            radio: {
              id: "kexp",
              name: "KEXP",
              streamUrl: "https://radio.example/kexp.mp3",
            },
          },
          id: "kexp",
          position,
          type: "station",
        },
        { data: {}, id: "lp", position, type: "filter" },
        {
          data: { effect: createNodeEffectConfig("compressor", "comp") },
          id: "comp",
          position,
          type: "compressor",
        },
        { data: {}, id: SPEAKERS_NODE_ID, position, type: "speakers" },
      ],
      version: 2,
      viewport: { x: 0, y: 0, zoom: 1 },
    })
  );
}

/**
 * Node mode's wiring in small: the Rack and the inspector share one
 * `useNodeInspector`, which picks its layout from the viewport.
 */
function Harness({
  store,
  onInspect,
}: {
  store: NodeStore;
  onInspect?: () => void;
}) {
  const isPhone = useIsMobile();
  const inspector = useNodeInspector({ isPhone, onInspect, store });
  const graph = nodeStoreModule.useNodeGraph(store);
  const inspectorShown = !isPhone && inspector.nodeId !== null;
  const actions = {
    fillSource: asyncNoop,
    fillStation: asyncNoop,
    fillStationFromUrl: async () => null,
    handleDeleteRadio: noop,
    handleEditRadio: noop,
    handleSaveSessionRadio: noop,
    handleToggleRadio: asyncNoop,
    inspectNode: inspector.inspect,
    radios: [],
    removeNode: noop,
    revealNode: noop,
    saveDiscoveredStation: noop,
    selectDiscoveredForStation: noop,
    swapEffect: noop,
  };
  const controls = {
    setPlaying: asyncNoop,
    setVolume: noop,
    toggleMute: noop,
  };
  return (
    <NodeActionsProvider value={actions}>
      {/* As in Node mode, the desktop inspector takes the Rack's place. */}
      {inspectorShown ? (
        <NodeInspector
          nodeId={inspector.nodeId}
          onClose={inspector.close}
          store={store}
        />
      ) : null}
      {graph && !inspectorShown ? (
        <NodeRack
          controls={controls}
          env={{ crossOriginIsolated: false }}
          graph={graph}
        />
      ) : null}
      {isPhone ? (
        <NodeInspector
          isPhone
          nodeId={inspector.nodeId}
          onClose={inspector.close}
          open={inspector.open}
          store={store}
        />
      ) : null}
    </NodeActionsProvider>
  );
}

function renderHarness(store: NodeStore, onInspect?: () => void) {
  const client = new QueryClient({
    defaultOptions: { queries: { enabled: false, retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <Harness onInspect={onInspect} store={store} />
    </QueryClientProvider>
  );
}

/** The MIDI learn targets inside `root`. */
function midiTargets(root: HTMLElement): string[] {
  return [...root.querySelectorAll("[data-midi-target]")].map(
    (element) => element.getAttribute("data-midi-target") ?? ""
  );
}

/** The Compressor's knobs past the first row, outside collapsed rows. */
function compressorKnobsPastFirstRow(): string[] {
  const sliders = new Set(
    getEffectParamDefs("compressor")
      .filter((param) => param.type === "slider")
      .map((param) => param.key)
  );
  const rows = EFFECT_LAYOUTS.compressor?.rows ?? [];
  return rows
    .slice(1)
    .flatMap((row) => (row.collapsible ? [] : row.keys))
    .filter((key) => sliders.has(key));
}

describe("isInspectable", () => {
  test("sources and outputs expose settings; a Merge has none", () => {
    const radio = (id: string) => ({
      id,
      name: id,
      streamUrl: `https://radio.example/${id}.mp3`,
    });
    const graph = nodeGraphSchema.parse({
      edges: [],
      nodes: [
        {
          data: { radio: radio("station") },
          id: "station",
          position,
          type: "station",
        },
        {
          data: { radio: radio("track") },
          id: "track",
          position,
          type: "platform",
        },
        { data: { radio: radio("file") }, id: "file", position, type: "file" },
        {
          data: { radio: null },
          id: "empty-station",
          position,
          type: "station",
        },
        { id: "empty-track", position, type: "platform" },
        { id: "empty-file", position, type: "file" },
        { id: "input", position, type: "deviceIn" },
        { data: {}, id: "merge", position, type: "merge" },
        { data: {}, id: "speakers", position, type: "speakers" },
      ],
      version: 2,
    });
    expect(
      Object.fromEntries(
        graph.nodes.map((node) => [node.id, isInspectable(node)])
      )
    ).toEqual({
      "empty-file": true,
      "empty-station": true,
      "empty-track": true,
      file: true,
      input: true,
      merge: false,
      speakers: true,
      station: true,
      track: true,
    });
  });
});

describe("NodeInspector", () => {
  test("Inspect reveals the desktop panel before showing the node", () => {
    const store = createStore();
    const expand = mock(() => {
      expect(store.state.selection.nodes).toEqual([]);
    });
    const view = renderHarness(store, expand);
    fireEvent.click(view.getByRole("button", { name: "Compressor settings" }));
    expect(expand).toHaveBeenCalledTimes(1);
    expect(view.getByRole("region", { name: "Compressor" })).toBeTruthy();
  });

  test("a patch with no lanes still exposes empty sources, inputs, loose FX and outputs", () => {
    const store = nodeStoreModule.createNodeStore(
      nodeGraphSchema.parse({
        edges: [],
        nodes: [
          { data: {}, id: "station", position, type: "station" },
          { id: "track", position, type: "platform" },
          { id: "file", position, type: "file" },
          { id: "input", position, type: "deviceIn" },
          { id: "output", position, type: "deviceOut" },
          {
            data: { effect: createNodeEffectConfig("compressor", "comp") },
            id: "comp",
            position,
            type: "compressor",
          },
          { id: "speakers", position, type: "speakers" },
        ],
        version: 2,
      })
    );
    const view = renderHarness(store);
    const checkSettings = (name: string, check: () => void) => {
      fireEvent.click(view.getByRole("button", { name: `${name} settings` }));
      check();
      fireEvent.click(view.getByRole("button", { name: "Close settings" }));
    };
    checkSettings("Empty Station", () =>
      expect(view.getByPlaceholderText("Search or paste a stream")).toBeTruthy()
    );
    checkSettings("Empty Track", () =>
      expect(view.getByRole("combobox", { name: "Platform" })).toBeTruthy()
    );
    checkSettings("Empty File", () =>
      expect(view.getByText("Browse files")).toBeTruthy()
    );
    checkSettings("Audio input", () => {
      expect(
        view.getByRole("button", { name: "Allow microphone" })
      ).toBeTruthy();
      expect(
        view.queryByRole("combobox", { name: "Input channels" })
      ).toBeNull();
    });
    checkSettings("Output device", () =>
      expect(
        view.getByText(
          "This browser can’t select an output device. Connect to Speakers instead."
        )
      ).toBeTruthy()
    );
    checkSettings("Speakers", () =>
      expect(view.getByRole("slider", { name: "Volume all" })).toBeTruthy()
    );
    checkSettings("Compressor", () =>
      expect(view.getByRole("slider", { name: "Threshold" })).toBeTruthy()
    );
  });

  test("a restored local File can be picked again from the Rack", () => {
    const store = nodeStoreModule.createNodeStore(
      nodeGraphSchema.parse({
        edges: [],
        nodes: [
          {
            data: {
              radio: {
                enabled: true,
                id: "lost-file",
                name: "Lost.wav",
                platformMetadata: {
                  filename: "Lost.wav",
                  platform: "local-file",
                },
                streamUrl: "blob:https://radio.test/old",
              },
            },
            id: "file",
            position,
            type: "file",
          },
          { id: "speakers", position, type: "speakers" },
        ],
        version: 2,
      })
    );
    const view = renderHarness(store);
    fireEvent.click(view.getByRole("button", { name: REPICK_FILE }));
    expect(view.getByRole("button", { name: "Browse files" })).toBeTruthy();
  });

  test("a restored local folder hides its dead tracklist until picked again", () => {
    const store = nodeStoreModule.createNodeStore(
      nodeGraphSchema.parse({
        edges: [],
        nodes: [
          {
            data: {
              radio: {
                enabled: true,
                id: "lost-folder",
                name: "Lost.wav",
                platformMetadata: {
                  isLocal: true,
                  itemType: "playlist",
                  platform: "static-audio",
                  streamUrl: "blob:https://radio.test/one",
                  tracks: [
                    { streamUrl: "blob:https://radio.test/one", title: "One" },
                    { streamUrl: "blob:https://radio.test/two", title: "Two" },
                  ],
                  url: "",
                },
                streamUrl: "blob:https://radio.test/one",
              },
            },
            id: "file",
            position,
            type: "file",
          },
          { id: "speakers", position, type: "speakers" },
        ],
        version: 2,
      })
    );
    const view = renderHarness(store);
    fireEvent.click(view.getByRole("button", { name: REPICK_FILE }));
    expect(view.getByRole("button", { name: "Browse files" })).toBeTruthy();
    expect(view.queryByLabelText("Current track")).toBeNull();
    expect(view.queryByText("Two")).toBeNull();
  });

  test("a queued strip edit cannot follow the selection into another source", async () => {
    const store = createStore();
    nodeStoreModule.commitNodeGraph(
      (graph) =>
        nodeGraphSchema.parse({
          ...graph,
          nodes: [
            ...graph.nodes,
            {
              data: {
                radio: {
                  id: "second",
                  name: "Second",
                  streamUrl: "https://radio.example/second.mp3",
                },
              },
              id: "second",
              position,
              type: "station",
            },
          ],
        }),
      store
    );
    nodeStoreModule.setNodeSelection({ edges: [], nodes: ["kexp"] }, store);
    const view = renderHarness(store);
    act(() => {
      fireEvent.keyDown(view.getByRole("slider", { name: "Pan KEXP" }), {
        key: "ArrowRight",
      });
      fireEvent.keyDown(view.getByRole("slider", { name: "Trim KEXP" }), {
        key: "ArrowUp",
      });
      nodeStoreModule.setNodeSelection({ edges: [], nodes: ["second"] }, store);
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 60)));
    const station = store.state.graph?.nodes.find(
      (node) => node.id === "second"
    );
    expect(station?.type).toBe("station");
    if (station?.type === "station") {
      expect(station.data.strip.trimDb).toBe(0);
      expect(station.data.strip.pan).toBe(0);
    }
  });

  test("selecting an FX node shows its full params", () => {
    const store = createStore();
    const view = renderHarness(store);
    expect(view.queryByRole("region", { name: "Compressor" })).toBeNull();

    act(() => {
      nodeStoreModule.setNodeSelection({ edges: [], nodes: ["comp"] }, store);
    });

    const panel = view.getByRole("region", { name: "Compressor" });
    const targets = midiTargets(panel);
    // Beyond the node body's first row, as MIDI-learnable node targets.
    const pastFirstRow = compressorKnobsPastFirstRow();
    expect(pastFirstRow.length).toBeGreaterThan(0);
    for (const key of ["threshold", ...pastFirstRow]) {
      expect(targets).toContain(`node:comp:${key}`);
    }
    expect(targets).toContain("node:comp:dryWet");
    expect(within(panel).getByRole("switch", { name: "Compressor on" }));

    // A Station shows its channel strip; a multiple selection nothing.
    act(() => {
      nodeStoreModule.setNodeSelection({ edges: [], nodes: ["kexp"] }, store);
    });
    expect(view.queryByRole("region", { name: "Compressor" })).toBeNull();
    expect(view.getByRole("region", { name: "KEXP" })).toBeTruthy();
    act(() => {
      nodeStoreModule.setNodeSelection(
        { edges: [], nodes: ["comp", "lp"] },
        store
      );
    });
    expect(view.queryByRole("region", { name: "Compressor" })).toBeNull();
  });

  test("a knob turn is throttled into the patch and its release is one undo step", async () => {
    const store = createStore();
    nodeStoreModule.setNodeSelection({ edges: [], nodes: ["comp"] }, store);
    const view = renderHarness(store);
    const before = store.state.graph;

    const knob = within(view.getByRole("region", { name: "Compressor" }))
      .getAllByRole("slider")
      .find((slider) => slider.getAttribute("aria-label") === "Threshold");
    expect(knob).toBeTruthy();
    act(() => {
      fireEvent.keyDown(knob as HTMLElement, { key: "ArrowUp" });
    });
    const threshold = (graph: typeof before) => {
      const comp = graph?.nodes.find((node) => node.id === "comp");
      return (comp?.data as { effect: { threshold: number } } | undefined)
        ?.effect.threshold;
    };
    expect(threshold(store.state.graph) ?? 0).toBeGreaterThan(
      threshold(before) ?? 0
    );
    // Mid-turn, nothing is an undo step yet.
    expect(store.state.history.present).toBe(before);

    act(() => {
      fireEvent.keyUp(knob as HTMLElement, { key: "ArrowUp" });
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 80)));
    expect(store.state.history.present).toBe(store.state.graph);
    expect(store.state.history.past.at(-1)).toBe(before ?? undefined);
  });

  test("closing clears the selection, back to the Rack", () => {
    const store = createStore();
    nodeStoreModule.setNodeSelection({ edges: [], nodes: ["comp"] }, store);
    const view = renderHarness(store);

    fireEvent.click(view.getByRole("button", { name: "Close settings" }));

    expect(store.state.selection.nodes).toEqual([]);
    expect(view.queryByRole("region", { name: "Compressor" })).toBeNull();
  });

  test("a Rack FX chip opens the inspector for that effect", () => {
    const store = createStore();
    const view = renderHarness(store);

    fireEvent.click(view.getByRole("button", { name: "Compressor settings" }));

    expect(store.state.selection.nodes).toEqual(["comp"]);
    const panel = view.getByRole("region", { name: "Compressor" });
    expect(midiTargets(panel)).toContain("node:comp:threshold");

    // A native strip chip opens its knobs.
    fireEvent.click(
      within(panel).getByRole("button", { name: "Close settings" })
    );
    fireEvent.click(view.getByRole("button", { name: "Filter settings" }));
    const filter = view.getByRole("region", { name: "Filter" });
    expect(midiTargets(filter)).toEqual(["node:lp:frequency", "node:lp:Q"]);
  });

  test("a chip moves focus into the inspector, and closing hands it back", () => {
    const store = createStore();
    const view = renderHarness(store);
    const chip = view.getByRole("button", { name: "Compressor settings" });
    chip.focus();

    fireEvent.click(chip);

    // The chip left with the Rack; the panel holds focus, not the page.
    const panel = view.getByRole("region", { name: "Compressor" });
    expect(document.activeElement).toBe(panel);

    const close = within(panel).getByRole("button", { name: "Close settings" });
    close.focus();
    fireEvent.click(close);

    expect(document.activeElement).toBe(
      view.getByRole("button", { name: "Compressor settings" })
    );
  });

  test("a canvas selection leaves focus where it is", () => {
    const store = createStore();
    const view = renderHarness(store);
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    outside.focus();

    act(() => {
      nodeStoreModule.setNodeSelection({ edges: [], nodes: ["comp"] }, store);
    });

    expect(view.getByRole("region", { name: "Compressor" })).toBeTruthy();
    expect(document.activeElement).toBe(outside);
    outside.remove();
  });

  test("a closing Drawer keeps its node while it slides away", () => {
    setViewportWidth(390);
    const store = createStore();
    let latest: ReturnType<InspectorModule["useNodeInspector"]> | undefined;
    function Probe() {
      latest = useNodeInspector({ isPhone: true, store });
      return null;
    }
    render(<Probe />);

    act(() => latest?.inspect("comp"));
    expect(latest).toMatchObject({ nodeId: "comp", open: true });

    act(() => latest?.close());
    expect(latest).toMatchObject({ nodeId: "comp", open: false });

    act(() => latest?.inspect("lp"));
    expect(latest).toMatchObject({ nodeId: "lp", open: true });
  });

  test("on a 390 px viewport it opens as a Drawer", () => {
    setViewportWidth(390);
    const store = createStore();
    const view = renderHarness(store);
    expect(view.queryByRole("dialog")).toBeNull();

    // Selecting on the canvas does not pop a Drawer over the patch.
    act(() => {
      nodeStoreModule.setNodeSelection({ edges: [], nodes: ["comp"] }, store);
    });
    expect(view.queryByRole("dialog")).toBeNull();
    expect(view.queryByRole("region", { name: "Compressor" })).toBeNull();

    fireEvent.click(view.getByRole("button", { name: "Compressor settings" }));

    const drawer = view.getByRole("dialog", { name: "Compressor settings" });
    expect(drawer.getAttribute("data-slot")).toBe("drawer-popup");
    expect(drawer.hasAttribute("data-node-inspector")).toBe(true);
    expect(midiTargets(drawer)).toContain("node:comp:threshold");
    expect(within(drawer).getByRole("switch", { name: "Compressor on" }));

    // Removing the node closes its Drawer.
    act(() => {
      nodeStoreModule.commitNodeGraph(
        (graph) => ({
          ...graph,
          nodes: graph.nodes.filter((node) => node.id !== "comp"),
        }),
        store
      );
    });
    expect(view.queryByRole("dialog")).toBeNull();
  });
});

describe("NodeInspector: a phone's drawer", () => {
  function drawerOf(nodeId: string, store = createStore()) {
    setViewportWidth(390);
    const removeNode = mock(noop);
    const swapEffect = mock(noop);
    const client = new QueryClient({
      defaultOptions: { queries: { enabled: false, retry: false } },
    });
    const view = render(
      <QueryClientProvider client={client}>
        <NodeActionsProvider
          value={
            { radios: [], removeNode, swapEffect } as unknown as Parameters<
              typeof NodeActionsProvider
            >[0]["value"]
          }
        >
          <NodeInspector isPhone nodeId={nodeId} onClose={noop} store={store} />
        </NodeActionsProvider>
      </QueryClientProvider>
    );
    return {
      drawer: within(view.getByRole("dialog")),
      removeNode,
      store,
      swapEffect,
    };
  }

  test("has what a station's card has on a desktop: Play, volume and its menu", () => {
    const { drawer } = drawerOf("kexp");
    expect(drawer.getByRole("button", { name: "Play KEXP" })).toBeTruthy();
    expect(drawer.getByRole("slider", { name: "Volume KEXP" })).toBeTruthy();
    expect(drawer.getAllByRole("button", { name: /mute/i })).toHaveLength(1);
    expect(
      drawer.getByRole("button", { name: "Options for KEXP" })
    ).toBeTruthy();
  });

  test("has an effect's menu", () => {
    const { drawer, removeNode, swapEffect } = drawerOf("comp");
    const choose = (name: string) => {
      fireEvent.click(
        drawer.getByRole("button", { name: "Options for Compressor" })
      );
      fireEvent.click(within(document.body).getByRole("menuitem", { name }));
    };
    choose("Swap effect…");
    expect(swapEffect).toHaveBeenCalledWith("comp");
    choose("Remove");
    expect(removeNode).toHaveBeenCalledWith("comp");
  });

  test("opens for a Merge, too, which only goes", () => {
    const store = createStore();
    nodeStoreModule.commitNodeGraph(
      (graph) => ({
        ...graph,
        nodes: [
          ...graph.nodes,
          { data: {}, id: "merge", position, type: "merge" },
        ],
      }),
      store
    );
    const { drawer, removeNode } = drawerOf("merge", store);
    fireEvent.click(drawer.getByRole("button", { name: "Remove" }));
    expect(removeNode).toHaveBeenCalledWith("merge");
  });
});

describe("NodeInspector: a Track's tracklist", () => {
  function albumStore(): NodeStore {
    const { AUDIO_IN_HANDLE, AUDIO_OUT_HANDLE, SPEAKERS_NODE_ID } = templates;
    return nodeStoreModule.createNodeStore(
      nodeGraphSchema.parse({
        edges: [
          {
            id: `album->${SPEAKERS_NODE_ID}`,
            source: "album",
            sourceHandle: AUDIO_OUT_HANDLE,
            target: SPEAKERS_NODE_ID,
            targetHandle: AUDIO_IN_HANDLE,
          },
        ],
        nodes: [
          {
            data: {
              radio: {
                id: "album",
                name: "An album",
                platformMetadata: {
                  itemType: "album",
                  platform: "bandcamp",
                  tracks: [
                    { name: "One", streamUrl: "https://media.example/1.mp3" },
                    { name: "Two", streamUrl: "https://media.example/2.mp3" },
                  ],
                  url: "https://artist.bandcamp.com/album/an-album",
                },
                streamUrl: "https://media.example/2.mp3",
              },
            },
            id: "album",
            position,
            type: "platform",
          },
          { data: {}, id: SPEAKERS_NODE_ID, position, type: "speakers" },
        ],
        version: 2,
        viewport: { x: 0, y: 0, zoom: 1 },
      })
    );
  }

  test("a Track's strip has speed with key lock, a seek bar, loop and cue; no stream details", () => {
    const store = albumStore();
    nodeStoreModule.setNodeSelection({ edges: [], nodes: ["album"] }, store);
    const view = renderHarness(store);
    const panel = view.getByRole("region", { name: "An album" });

    expect(within(panel).getByRole("slider", { name: "Speed An album" }));
    expect(within(panel).getByRole("button", { name: "Key lock An album" }));
    expect(within(panel).getByRole("button", { name: "Loop An album" }));
    expect(within(panel).getByRole("button", { name: "Set cue" }));
    expect(within(panel).queryByText("Format")).toBeNull();

    act(() => {
      fireEvent.click(
        within(panel).getByRole("button", { name: "Loop An album" })
      );
    });
    const album = store.state.graph?.nodes.find((node) => node.id === "album");
    expect(album?.type === "platform" && album.data.strip.loop).toBe(true);
  });

  test("a Station's strip shows its stream, not a transport", () => {
    const store = createStore();
    nodeStoreModule.setNodeSelection({ edges: [], nodes: ["kexp"] }, store);
    const view = renderHarness(store);
    const panel = view.getByRole("region", { name: "KEXP" });

    expect(within(panel).getByRole("slider", { name: "Trim KEXP" }));
    expect(within(panel).getByRole("slider", { name: "Pan KEXP" }));
    expect(within(panel).getByRole("button", { name: "Solo KEXP" }));
    expect(within(panel).getByText("Progressive")).toBeTruthy();
    expect(within(panel).queryByRole("slider", { name: "Speed KEXP" })).toBe(
      null
    );
    expect(within(panel).queryByText("Set cue")).toBeNull();
  });

  test("a click on a track plays it at its place in the list", async () => {
    const { getNodePlayback } = await import("@/lib/node-playback");
    const playTrack = spyOn(getNodePlayback(), "playTrack").mockResolvedValue();
    try {
      const store = albumStore();
      nodeStoreModule.setNodeSelection({ edges: [], nodes: ["album"] }, store);
      const view = renderHarness(store);
      fireEvent.click(view.getByRole("button", { name: /Two$/ }));
      expect(playTrack).toHaveBeenCalledWith(
        "album",
        "https://media.example/2.mp3",
        1
      );
    } finally {
      playTrack.mockRestore();
    }
  });

  test("a repeated song is marked and picked by its place in the list", async () => {
    const { TracklistView } = await import("../dj/deck/deck-tracklist");
    const song = (name: string) => ({
      name,
      streamUrl: `https://media.example/${name}.mp3`,
    });
    const onPlayTrack = mock(async () => undefined);
    const view = render(
      <TracklistView
        currentTrackIndex={2}
        onPlayTrack={onPlayTrack}
        tracks={["A", "B", "A", "C"].map(song)}
      />
    );

    const [first, , repeated] = view.getAllByRole("button", { name: /[A-C]$/ });
    expect(view.getAllByLabelText("Current track")).toHaveLength(1);
    for (const row of [
      first,
      repeated,
      view.getByRole("button", { name: "Previous track" }),
      view.getByRole("button", { name: "Next track" }),
    ]) {
      if (row) {
        fireEvent.click(row);
      }
    }
    expect(onPlayTrack.mock.calls as unknown[]).toEqual([
      [song("A").streamUrl, 0],
      [song("A").streamUrl, 2],
      [song("B").streamUrl, 1],
      [song("C").streamUrl, 3],
    ]);
  });

  test("the Rack opens an album's tracks in the inspector, the current one marked", () => {
    const view = renderHarness(albumStore());

    fireEvent.click(view.getByRole("button", { name: "Tracks of An album" }));

    const panel = view.getByRole("region", { name: "An album" });
    const rows = within(panel)
      .getAllByRole("button")
      .map((row) => row.textContent);
    expect(rows).toContain("1One");
    expect(within(panel).getByLabelText("Current track")).toBeTruthy();
    expect(
      within(panel).getByRole("button", { name: "Next track" })
    ).toHaveProperty("disabled", true);
  });
});

test("a running modulation context retains retry after native-host failure", async () => {
  const runtime = await import("@/lib/node-graph/modulation-runtime");
  const { ModulationControls } = await import("./control-node");
  const initial = runtime.modulationReadouts.state;
  const run = spyOn(runtime, "runModulation").mockImplementation(
    () => undefined
  );
  const graph = nodeGraphSchema.parse({
    edges: [],
    nodes: [
      { data: {}, id: "lfo-retry", position, type: "lfo" },
      { data: {}, id: "speakers", position, type: "speakers" },
    ],
    version: 2,
  });
  const [node] = graph.nodes;
  if (node?.type !== "lfo") {
    throw new Error("Missing LFO");
  }
  try {
    runtime.modulationReadouts.setState(() => ({
      ...initial,
      backends: { [node.id]: "unavailable" },
      error: null,
      nativeWarning: "Native modulation unavailable: host failed",
      status: "running",
    }));
    const view = render(<ModulationControls node={node} />);
    expect(view.queryByText("Running") === null).toBe(true);
    fireEvent.click(view.getByRole("button", { name: "Retry modulation" }));
    expect(run).toHaveBeenCalledTimes(1);
    act(() =>
      runtime.modulationReadouts.setState((state) => ({
        ...state,
        backends: { [node.id]: "DSP" },
        nativeWarning: null,
      }))
    );
    expect(view.getByText("Running")).toBeTruthy();
    expect(view.queryByRole("button", { name: "Retry modulation" })).toBeNull();
  } finally {
    run.mockRestore();
    act(() => runtime.modulationReadouts.setState(() => initial));
  }
});

test("a recovered modulation context hides its stale resume error and retry", async () => {
  const runtime = await import("@/lib/node-graph/modulation-runtime");
  const { ModulationControls } = await import("./control-node");
  const initial = runtime.modulationReadouts.state;
  const graph = nodeGraphSchema.parse({
    edges: [],
    nodes: [
      { data: {}, id: "lfo-recovered", position, type: "lfo" },
      { data: {}, id: "speakers", position, type: "speakers" },
    ],
    version: 2,
  });
  const [node] = graph.nodes;
  if (node?.type !== "lfo") {
    throw new Error("Missing LFO");
  }
  try {
    runtime.modulationReadouts.setState(() => ({
      ...initial,
      backends: { [node.id]: "DSP" },
      error: "AudioContext resume failed",
      nativeWarning: null,
      status: "error",
    }));
    const view = render(<ModulationControls node={node} />);
    expect(view.getByText("AudioContext resume failed")).toBeTruthy();
    expect(view.getByRole("button", { name: "Retry modulation" })).toBeTruthy();
    act(() =>
      runtime.modulationReadouts.setState((state) => ({
        ...state,
        status: "running",
      }))
    );
    expect(view.queryByText("Running") !== null).toBe(true);
    expect(view.queryByText("AudioContext resume failed") === null).toBe(true);
    expect(
      view.queryByRole("button", { name: "Retry modulation" }) === null
    ).toBe(true);
  } finally {
    act(() => runtime.modulationReadouts.setState(() => initial));
  }
});

test.each(["curve", "steps"] as const)(
  "rapid %s edits keep local feedback, flush the exact final pattern and make one undo step",
  async (type) => {
    const { ModulationControls } = await import("./control-node");
    const { ModuleControls } = await import("./module-frame");
    const graph = nodeGraphSchema.parse({
      edges: [],
      nodes: [
        {
          data:
            type === "steps"
              ? { values: [0.2, 0.5] }
              : {
                  points: [
                    { bend: 0, time: 0, value: 0.2 },
                    { bend: 0, time: 1, value: 0.5 },
                  ],
                },
          id: "pattern",
          position,
          type,
        },
        { id: "speakers", position, type: "speakers" },
      ],
      version: 2,
    });
    const store = nodeStoreModule.createNodeStore(graph);
    function Pattern() {
      const node = useStore(store, (state) => state.graph?.nodes[0]);
      return node && (node.type === "steps" || node.type === "curve") ? (
        <ModuleControls
          onRelease={() => nodeStoreModule.snapshotNodeGraph(store)}
        >
          <ModulationControls node={node} store={store} />
        </ModuleControls>
      ) : null;
    }
    let commits = 0;
    const subscription = store.subscribe(() => {
      commits += 1;
    });
    const view = render(<Pattern />);
    const clock = spyOn(Date, "now").mockReturnValue(1000);
    try {
      if (type === "curve") {
        const curve = view.getByRole("img", {
          name: "Envelope curve; edit point values below",
        });
        Object.defineProperty(curve, "setPointerCapture", { value: noop });
        Object.defineProperty(curve, "getBoundingClientRect", {
          value: () => ({ height: 100, left: 0, top: 0, width: 288 }),
        });
        const point = curve.querySelector('[data-point="0"]');
        if (!point) {
          throw new Error("Missing curve point");
        }
        fireEvent.pointerDown(point, { pointerId: 1 });
        for (let value = 1; value <= 20; value += 1) {
          fireEvent(
            curve,
            new dom.window.MouseEvent("pointermove", {
              bubbles: true,
              clientX: 8,
              clientY: 92 - value * 4,
            })
          );
        }
        expect(
          curve.querySelector('[data-point="0"]')?.getAttribute("cy")
        ).toBe("12");
        expect(commits).toBe(1);
        fireEvent.pointerUp(curve, { pointerId: 1 });
        expect(store.state.graph?.nodes[0]?.data).toMatchObject({
          points: [{ value: 80 / 84 }, { value: 0.5 }],
        });
      } else {
        const slider = view.getByRole("slider", { name: "Step 1 value" });
        for (let index = 0; index < 20; index += 1) {
          fireEvent.keyDown(slider, { key: "ArrowUp" });
        }
        expect(Number(slider.getAttribute("aria-valuenow"))).toBeCloseTo(0.4);
        expect(commits).toBe(1);
        fireEvent.keyUp(slider, { key: "ArrowUp" });
        const edited = store.state.graph?.nodes[0];
        if (edited?.type !== "steps") {
          throw new Error("Missing edited Steps");
        }
        expect(edited.data.values[0]).toBeCloseTo(0.4);
      }
      expect(commits).toBe(2);
    } finally {
      clock.mockRestore();
    }
    await act(() => new Promise((resolve) => setTimeout(resolve, 65)));
    expect(store.state.history.past).toHaveLength(1);
    const final = store.state.graph;
    act(() => {
      nodeStoreModule.undoNodeGraph(store);
    });
    expect(store.state.graph).toEqual(graph);
    act(() => {
      nodeStoreModule.redoNodeGraph(store);
    });
    expect(store.state.graph).toEqual(final);
    subscription.unsubscribe();
  }
);

test("unrelated FX edits do not render modulation assignments or their controls", async () => {
  const { ModulationAssignments } = await import("./modulation-cables");
  const graph = nodeGraphSchema.parse({
    edges: [
      {
        id: "control",
        source: "macro",
        sourceHandle: "out:control:main",
        target: "filter",
        targetHandle: "in:control:parameter",
      },
    ],
    nodes: [
      { id: "macro", position, type: "macro" },
      { data: {}, id: "filter", position, type: "filter" },
      { data: {}, id: "other", position, type: "gain" },
      { id: "speakers", position, type: "speakers" },
    ],
    version: 2,
  });
  const store = nodeStoreModule.createNodeStore(graph);
  const rendered = mock(() => undefined);
  const view = render(
    <Profiler id="cables" onRender={rendered}>
      <ModulationAssignments nodeId="filter" store={store} />
    </Profiler>
  );
  const count = rendered.mock.calls.length;
  act(() =>
    nodeStoreModule.commitNodeGraph(
      (current) => ({
        ...current,
        nodes: current.nodes.map((node) =>
          node.type === "gain"
            ? { ...node, data: { ...node.data, gainDb: -12 } }
            : node
        ),
      }),
      store
    )
  );
  expect(rendered).toHaveBeenCalledTimes(count);
  // A base value on the target does not change the parameter definitions either.
  act(() =>
    nodeStoreModule.commitNodeGraph(
      (current) => ({
        ...current,
        nodes: current.nodes.map((node) =>
          node.type === "filter"
            ? { ...node, data: { ...node.data, frequency: 500 } }
            : node
        ),
      }),
      store
    )
  );
  expect(rendered).toHaveBeenCalledTimes(count);
  act(() =>
    nodeStoreModule.commitNodeGraph(
      (current) => ({
        ...current,
        edges: current.edges.map((edge) => ({ ...edge, depth: -0.5 })),
      }),
      store
    )
  );
  expect(
    view
      .getByRole("slider", { name: "Modulation depth" })
      .getAttribute("aria-valuenow")
  ).toBe("-0.5");
  expect(rendered.mock.calls.length).toBeGreaterThan(count);
});

test("offscreen modulation traces stop live updates without unmounting controls", async () => {
  const runtime = await import("@/lib/node-graph/modulation-runtime");
  const { ModulationControls } = await import("./control-node");
  const callbacks: IntersectionObserverCallback[] = [];
  class VisibilityObserver {
    constructor(callback: IntersectionObserverCallback) {
      callbacks.push(callback);
    }
    observe() {
      /* Layout is supplied by the test. */
    }
    disconnect() {
      /* Nothing remains registered. */
    }
  }
  const previous = globalThis.IntersectionObserver;
  const initial = runtime.modulationReadouts.state;
  Object.defineProperty(globalThis, "IntersectionObserver", {
    configurable: true,
    value: VisibilityObserver,
    writable: true,
  });
  try {
    const graph = nodeGraphSchema.parse({
      edges: [],
      nodes: [
        { id: "lfo-visible", position, type: "lfo" },
        { id: "speakers", position, type: "speakers" },
      ],
      version: 2,
    });
    const [node] = graph.nodes;
    if (node?.type !== "lfo") {
      throw new Error("Missing LFO");
    }
    const rendered = mock(() => undefined);
    const view = render(
      <Profiler id="monitor" onRender={rendered}>
        <ModulationControls node={node} />
      </Profiler>
    );
    const [observer] = callbacks;
    if (!observer) {
      throw new Error("Missing trace observer");
    }
    const trace = view
      .getByRole("img", { name: "Live modulation trace" })
      .querySelector("polyline");
    const points = trace?.getAttribute("points");
    act(() =>
      observer(
        [{ isIntersecting: false } as IntersectionObserverEntry],
        {} as IntersectionObserver
      )
    );
    const count = rendered.mock.calls.length;
    act(() =>
      runtime.modulationReadouts.setState((state) => ({
        ...state,
        values: { [node.id]: 0.75 },
      }))
    );
    expect(rendered).toHaveBeenCalledTimes(count);
    expect(trace?.getAttribute("points")).toBe(points);
    expect(view.getByRole("slider", { name: "LFO free hz" })).toBeTruthy();
    act(() =>
      observer(
        [{ isIntersecting: true } as IntersectionObserverEntry],
        {} as IntersectionObserver
      )
    );
    expect(view.getByLabelText("Modulation output").textContent).toBe("0.750");
    expect(trace?.getAttribute("points")).not.toBe(points);
  } finally {
    cleanup();
    Object.defineProperty(globalThis, "IntersectionObserver", {
      configurable: true,
      value: previous,
      writable: true,
    });
    act(() => runtime.modulationReadouts.setState(() => initial));
  }
});

test("an external pattern replacement cancels the editor's queued write", async () => {
  const onChange = mock(() => undefined);
  const view = render(<StepsEditor onChange={onChange} values={[0.2, 0.5]} />);
  const slider = view.getByRole("slider", { name: "Step 1 value" });
  const clock = spyOn(Date, "now").mockReturnValue(1000);
  try {
    fireEvent.keyDown(slider, { key: "ArrowUp" });
    fireEvent.keyDown(slider, { key: "ArrowUp" });
    expect(onChange).toHaveBeenCalledTimes(1);
    view.rerender(<StepsEditor onChange={onChange} values={[0.9, 0.1]} />);
  } finally {
    clock.mockRestore();
  }
  await act(() => new Promise((resolve) => setTimeout(resolve, 65)));
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(slider.getAttribute("aria-valuenow")).toBe("0.9");
});
