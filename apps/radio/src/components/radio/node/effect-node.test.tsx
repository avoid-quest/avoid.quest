import {
  afterEach,
  beforeAll,
  describe,
  expect,
  jest,
  mock,
  test,
} from "bun:test";

// @ts-expect-error jsdom types are not installed in this workspace.
import { JSDOM } from "jsdom";

import type { EffectConfig } from "@/lib/audio";
import { offEffect } from "@/lib/audio/effects/effects.fixture";
import { numberOf } from "@/lib/audio/effects/values";
import type { NodeBypasses } from "@/lib/node-playback";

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

afterEach(cleanup);

// Radix Select measures and scrolls, which JSDOM does not do.
for (const [key, value] of Object.entries({
  hasPointerCapture: (): boolean => false,
  releasePointerCapture: (): void => undefined,
  scrollIntoView: (): void => undefined,
})) {
  Object.defineProperty(dom.window.HTMLElement.prototype, key, {
    configurable: true,
    value,
    writable: true,
  });
}

type EffectNodeModule = typeof import("./effect-node");
let EffectNode: EffectNodeModule["EffectNode"];
let EffectNodeBody: EffectNodeModule["EffectNodeBody"];
let bodyControls: (typeof import("@/components/audio/effect-params/parameter-rows"))["bodyControls"];
let BypassedBadge: (typeof import("./bypassed-badge"))["BypassedBadge"];
let NativeNodeBody: (typeof import("./native-strip-nodes"))["NativeNodeBody"];
let EFFECT_TYPES: (typeof import("@/lib/audio/effects/types"))["EFFECT_TYPES"];
let nodeStoreModule: typeof import("@/lib/node-graph/node-store");
let nodeGraphSchema: (typeof import("@/lib/node-graph/schema"))["nodeGraphSchema"];
let Store: (typeof import("@tanstack/react-store"))["Store"];
let flow: typeof import("./flow-adapter");
let NodeActionsProvider: (typeof import("./node-actions"))["NodeActionsProvider"];
let moduleFrame: typeof import("./module-frame");
let catalogue: typeof import("@/lib/node-graph/catalogue");
let nodePort: typeof import("./node-port");

beforeAll(async () => {
  ({ EffectNode, EffectNodeBody } = await import("./effect-node"));
  ({ bodyControls } =
    await import("@/components/audio/effect-params/parameter-rows"));
  ({ BypassedBadge } = await import("./bypassed-badge"));
  ({ NativeNodeBody } = await import("./native-strip-nodes"));
  ({ EFFECT_TYPES } = await import("@/lib/audio/effects/types"));
  nodeStoreModule = await import("@/lib/node-graph/node-store");
  ({ nodeGraphSchema } = await import("@/lib/node-graph/schema"));
  ({ Store } = await import("@tanstack/react-store"));
  flow = await import("./flow-adapter");
  ({ NodeActionsProvider } = await import("./node-actions"));
  moduleFrame = await import("./module-frame");
  catalogue = await import("@/lib/node-graph/catalogue");
  nodePort = await import("./node-port");
});

const noop = () => undefined;
const OPTIONS_BUTTON = /^Options for /u;

/** The controls' names end in their label: "Compressor threshold", or are it: "Delay". */
function endsWith(label: string): RegExp {
  return new RegExp(`(?:^| )${label}$`, "iu");
}

function renderBody(
  effect: EffectConfig,
  props: Partial<Parameters<typeof EffectNodeBody>[0]> = {}
) {
  return render(
    <EffectNodeBody
      effect={effect}
      onChange={noop}
      onRelease={noop}
      onRemove={noop}
      onStep={noop}
      {...props}
    />
  );
}

/** The accessible role each kind of body control has. */
const CONTROL_ROLES = {
  choice: "combobox",
  number: "slider",
  switch: "switch",
} as const;

describe("EffectNodeBody", () => {
  test("renders every shipped FX type with its first few controls", () => {
    const shipped = EFFECT_TYPES.filter((type) => type !== "Werkstatt");
    expect(shipped.length).toBeGreaterThan(19);

    for (const type of shipped) {
      const effect = offEffect(type, `fx-${type}`, 0);
      const view = renderBody(effect);
      const controls = bodyControls(type, 4);

      expect(controls.length).toBeGreaterThan(0);
      expect(controls.length).toBeLessThanOrEqual(4);
      for (const { label, parameter } of controls) {
        const control = view.getByRole(CONTROL_ROLES[parameter.kind], {
          name: endsWith(label),
        });
        expect(control).toBeTruthy();
        // The label is a sans row beside the control, not a knob caption.
        expect(view.getAllByText(label).length).toBeGreaterThan(0);
      }
      expect(view.getByRole("button", { name: OPTIONS_BUTTON })).toBeTruthy();
      cleanup();
    }
  });

  test("the enable switch and a select each take an undo step", () => {
    const onStep = mock((_patch: Partial<EffectConfig>) => undefined);
    const view = renderBody(offEffect("Compressor", "c1", 0), {
      onStep,
    });

    fireEvent.click(view.getByRole("switch", { name: "Compressor on" }));

    expect(onStep).toHaveBeenCalledWith({ enabled: true });
  });

  test("a knob of a band that is off switches it on, as the body has no switch for it", () => {
    const onChange = mock((_patch: Partial<EffectConfig>) => undefined);
    const eq = offEffect("Revamp", "eq");
    const view = renderBody(eq, { onChange });
    fireEvent.keyDown(view.getByRole("slider", { name: "Revamp mid bell" }), {
      key: "ArrowUp",
    });
    expect(onChange).toHaveBeenLastCalledWith({
      "midBell.enabled": true,
      "midBell.gain": expect.any(Number),
    });

    cleanup();
    const next = { ...eq, "midBell.enabled": true };
    const on = renderBody(next, { onChange });
    fireEvent.keyDown(on.getByRole("slider", { name: "Revamp mid bell" }), {
      key: "ArrowUp",
    });
    expect(Object.keys(onChange.mock.lastCall?.[0] ?? {})).toEqual([
      "midBell.gain",
    ]);
  });

  test("a numeric select commits a number, as the effect rack does", async () => {
    const onStep = mock((_patch: Partial<EffectConfig>) => undefined);
    const view = renderBody(offEffect("Fold", "f1", 0), {
      onStep,
    });

    fireEvent.click(
      view.getByRole("combobox", { name: endsWith("Over Sampling") })
    );
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    const option = view.getByRole("option", { name: "8x" });
    fireEvent.pointerDown(option);
    fireEvent.click(option);

    expect(onStep).toHaveBeenCalledWith({ overSampling: 2 });
  });

  test("its menu offers Swap effect… when the node can swap", () => {
    const onSwap = mock(() => undefined);
    const view = renderBody(offEffect("Delay", "d1", 0), {
      onSwap,
    });

    act(() => {
      fireEvent.click(view.getByRole("button", { name: OPTIONS_BUTTON }));
    });
    act(() => {
      fireEvent.click(view.getByRole("menuitem", { name: "Swap effect…" }));
    });

    expect(onSwap).toHaveBeenCalledTimes(1);
    cleanup();

    const plain = renderBody(offEffect("Delay", "d1", 0));
    act(() => {
      fireEvent.click(plain.getByRole("button", { name: OPTIONS_BUTTON }));
    });
    expect(plain.queryByRole("menuitem", { name: "Swap effect…" })).toBeNull();
  });

  test("says in its header that it plays dry", () => {
    const view = renderBody(offEffect("Delay", "p1", 0), {
      bypassed: "The effects couldn't load.",
    });

    expect(view.getByText("bypassed")).toBeTruthy();
  });

  test("arrow keys on a focused knob turn it", () => {
    const onChange = mock((_patch: Partial<EffectConfig>) => undefined);
    const outside = mock(() => undefined);
    const effect = offEffect("Compressor", "c1", 0);
    const view = render(
      // biome-ignore lint/a11y/noStaticElementInteractions: stands in for the canvas node wrapper
      // biome-ignore lint/a11y/noNoninteractiveElementInteractions: stands in for the canvas node wrapper
      <div onKeyDown={outside}>
        <EffectNodeBody
          effect={effect}
          onChange={onChange}
          onRelease={noop}
          onRemove={noop}
          onStep={noop}
        />
      </div>
    );

    const knob = view.getByRole("slider", { name: "Compressor threshold" });
    knob.focus();
    fireEvent.keyDown(knob, { key: "ArrowUp" });

    expect(onChange).toHaveBeenCalledTimes(1);
    const [patch] = onChange.mock.calls[0] ?? [];
    expect((patch as { threshold: number }).threshold).toBeGreaterThan(
      numberOf(effect, "threshold")
    );
    expect(outside).not.toHaveBeenCalled();
  });

  /** Turns `knob` by one wheel tick. */
  const wheel = (knob: HTMLElement) => {
    act(() => {
      knob.dispatchEvent(
        new dom.window.WheelEvent("wheel", {
          bubbles: true,
          cancelable: true,
          deltaY: -120,
        })
      );
    });
  };

  test("a wheel turn on a knob takes one undo step once the wheel settles", () => {
    jest.useFakeTimers();
    try {
      const onChange = mock((_patch: Partial<EffectConfig>) => undefined);
      const onRelease = mock(() => undefined);
      const view = renderBody(offEffect("Compressor", "c1", 0), {
        onChange,
        onRelease,
      });

      const knob = view.getByRole("slider", { name: "Compressor threshold" });
      // A trackpad's ticks, closer together than the settle time.
      for (let tick = 0; tick < 20; tick += 1) {
        wheel(knob);
        jest.advanceTimersByTime(16);
      }

      expect(onChange).toHaveBeenCalled();
      expect(onRelease).not.toHaveBeenCalled();
      jest.advanceTimersByTime(moduleFrame.WHEEL_SETTLE_MS);
      expect(onRelease).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  test("a wheel moved to another knob takes the first knob's step there and then", () => {
    jest.useFakeTimers();
    try {
      const onRelease = mock(() => undefined);
      const view = renderBody(offEffect("Compressor", "c1", 0), { onRelease });

      wheel(view.getByRole("slider", { name: "Compressor threshold" }));
      jest.advanceTimersByTime(10);
      expect(onRelease).not.toHaveBeenCalled();
      wheel(view.getByRole("slider", { name: "Compressor ratio" }));
      expect(onRelease).toHaveBeenCalledTimes(1);
      jest.advanceTimersByTime(moduleFrame.WHEEL_SETTLE_MS);
      expect(onRelease).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  test("a gesture started before the last release lands takes that step first", () => {
    jest.useFakeTimers();
    try {
      const onRelease = mock(() => undefined);
      const view = renderBody(offEffect("Compressor", "c1", 0), { onRelease });

      fireEvent.pointerUp(
        view.getByRole("slider", { name: "Compressor threshold" })
      );
      jest.advanceTimersByTime(moduleFrame.RELEASE_DELAY_MS / 2);
      expect(onRelease).not.toHaveBeenCalled();
      const ratio = view.getByRole("slider", { name: "Compressor ratio" });
      // JSDOM has no pointer capture.
      ratio.setPointerCapture = noop;
      fireEvent.pointerDown(ratio);
      expect(onRelease).toHaveBeenCalledTimes(1);
      // The first release's timer is spent; nothing lands mid-gesture.
      jest.advanceTimersByTime(moduleFrame.WHEEL_SETTLE_MS);
      expect(onRelease).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe("EffectNode on the canvas", () => {
  const compressorEffect = () => ({
    ...offEffect("Compressor", "comp", 0),
    enabled: true,
  });

  /** A selected Compressor on a real React Flow, and its position moves. */
  function mountCompressor(effect: EffectConfig) {
    nodeStoreModule.loadNodeGraph(
      nodeGraphSchema.parse({
        edges: [],
        nodes: [
          {
            data: { effect },
            id: "comp",
            position: { x: 0, y: 0 },
            type: "Compressor",
          },
          { id: "speakers", position: { x: 400, y: 0 }, type: "speakers" },
        ],
        version: 3,
      })
    );
    const onNodesChange = mock((_changes: Iterable<unknown>) => undefined);
    const actions = {
      fillSource: noop,
      fillStation: noop,
      fillStationFromUrl: async () => null,
      handleDeleteRadio: noop,
      handleEditRadio: noop,
      handleSaveSessionRadio: noop,
      handleToggleRadio: noop,
      radios: [],
      removeNode: noop,
      saveDiscoveredStation: noop,
      selectDiscoveredForStation: noop,
      swapEffect: noop,
    } as unknown as Parameters<typeof NodeActionsProvider>[0]["value"];

    function Canvas() {
      const graph = nodeStoreModule.useNodeGraph();
      const node = graph?.nodes[0];
      return (
        <div style={{ height: 600, width: 800 }}>
          <flow.ReactFlow
            nodes={
              node
                ? [
                    {
                      data: node.data,
                      id: node.id,
                      position: node.position,
                      selected: true,
                      type: node.type,
                    },
                  ]
                : []
            }
            nodeTypes={{ Compressor: EffectNode }}
            onNodesChange={onNodesChange}
          />
        </div>
      );
    }

    const view = render(
      <NodeActionsProvider value={actions}>
        <flow.ReactFlowProvider>
          <Canvas />
        </flow.ReactFlowProvider>
      </NodeActionsProvider>
    );
    const moves = () =>
      onNodesChange.mock.calls
        .flatMap(([changes]) => [...(changes as Iterable<{ type: string }>)])
        .filter((change) => change.type === "position");
    // React Flow keeps a node hidden until it is measured, which JSDOM
    // never is, and a hidden element has no accessible name.
    const byLabel = (selector: string) =>
      view.container.querySelector(selector) as HTMLElement;
    return { byLabel, moves, onNodesChange, view };
  }

  afterEach(() => {
    nodeStoreModule.loadNodeGraph(null);
  });

  test("arrow keys on a focused knob change its value and do not move the node", () => {
    const effect = compressorEffect();
    const { byLabel, moves, onNodesChange, view } = mountCompressor(effect);
    const wrapper = view.container.querySelector(
      ".react-flow__node"
    ) as HTMLElement | null;
    expect(wrapper).toBeTruthy();

    // The harness moves a selected node: an arrow on the node itself does.
    act(() => {
      fireEvent.keyDown(wrapper as HTMLElement, { key: "ArrowRight" });
    });
    expect(moves().length).toBeGreaterThan(0);
    onNodesChange.mockClear();

    const knob = byLabel('[role="slider"][aria-label="Compressor threshold"]');
    knob.focus();
    act(() => {
      fireEvent.keyDown(knob, { key: "ArrowUp" });
    });

    const stored = nodeStoreModule.nodeStore.state.graph?.nodes[0]?.data as
      | { effect: { threshold: number } }
      | undefined;
    expect(stored?.effect.threshold).toBeGreaterThan(
      numberOf(effect, "threshold")
    );
    expect(knob.getAttribute("aria-valuenow")).toBe(
      String(stored?.effect.threshold)
    );
    expect(moves()).toEqual([]);
  });

  test("keys in the header's switch and menu do not move the node", () => {
    const { byLabel, moves } = mountCompressor(compressorEffect());

    const toggle = byLabel('[role="switch"][aria-label="Compressor on"]');
    toggle.focus();
    act(() => {
      fireEvent.keyDown(toggle, { key: "ArrowRight" });
    });
    expect(moves()).toEqual([]);

    // The menu portals out of the node, but its keys bubble through React.
    const trigger = byLabel('[aria-label="Options for Compressor"]');
    act(() => {
      fireEvent.click(trigger);
    });
    const menu = document.querySelector('[role="menu"]') as HTMLElement | null;
    expect(menu).toBeTruthy();
    act(() => {
      fireEvent.keyDown(menu as HTMLElement, { key: "ArrowDown" });
    });
    expect(moves()).toEqual([]);
  });

  test("Cmd+Z from a focused knob still reaches the app's shortcuts", () => {
    const { byLabel } = mountCompressor(compressorEffect());
    const seen: string[] = [];
    const listener = (event: KeyboardEvent) => {
      seen.push(`${event.metaKey ? "Meta+" : ""}${event.key}`);
    };
    window.addEventListener("keydown", listener);
    try {
      const knob = byLabel(
        '[role="slider"][aria-label="Compressor threshold"]'
      );
      knob.focus();
      act(() => {
        fireEvent.keyDown(knob, { key: "z", metaKey: true });
        fireEvent.keyDown(knob, { key: "Backspace" });
        fireEvent.keyDown(knob, { key: "ArrowUp" });
      });
    } finally {
      window.removeEventListener("keydown", listener);
    }

    // Undo goes on; Delete and the arrows stay on the knob.
    expect(seen).toEqual(["Meta+z"]);
  });
});

describe("BypassedBadge", () => {
  test("shows what node playback published for the node, and nothing else", () => {
    const store = new Store<NodeBypasses>({
      comp: "This browser can't run effects.",
    });
    const view = render(
      <>
        <BypassedBadge nodeId="comp" store={store} />
        <BypassedBadge nodeId="other" store={store} />
      </>
    );

    expect(view.getByText("bypassed").getAttribute("title")).toBe(
      "This browser can't run effects."
    );

    act(() => {
      store.setState(() => ({
        comp: "The effects couldn't load.",
      }));
    });

    expect(view.getByText("bypassed").getAttribute("title")).toBe(
      "The effects couldn't load."
    );
  });

  test("a tap says why, as a finger opens no title", async () => {
    const { toast } = await import("sonner");
    const why = "Effects are off: this device is too slow.";
    const view = render(
      <BypassedBadge
        nodeId="comp"
        store={new Store<NodeBypasses>({ comp: why })}
      />
    );

    fireEvent.click(view.getByRole("button", { name: "bypassed" }));
    expect(toast.getToasts().at(-1)).toMatchObject({ title: why });
    toast.dismiss();
  });
});

describe("NativeNodeBody", () => {
  test("Crossfade is one fader between A and B", () => {
    const onChange = mock((_patch: unknown) => undefined);
    const view = render(
      <NativeNodeBody
        node={{
          data: { position: 0.3 },
          id: "x",
          position: { x: 0, y: 0 },
          type: "crossfade",
        }}
        onChange={onChange}
        onRelease={noop}
        onRemove={noop}
        onStep={noop}
      />
    );
    const fader = view.getByRole("slider", { name: "Crossfade position" });
    expect(view.getAllByRole("slider")).toEqual([fader]);
    expect(fader.getAttribute("aria-valuetext")).toBe("30%");
    expect(view.container.textContent).toBe("CrossfadeAB");
    expect(
      view.container.querySelector('[data-midi-target="node:x:position"]')
    ).toBeTruthy();
    fireEvent.keyDown(fader, { key: "End" });
    expect(onChange).toHaveBeenCalledWith({ position: 1 });
  });

  test("Filter, Pan and Gain render their controls", () => {
    const filter = render(
      <NativeNodeBody
        node={{
          data: { frequency: 1000, Q: 1, type: "lowpass" },
          id: "f",
          position: { x: 0, y: 0 },
          type: "filter",
        }}
        onChange={noop}
        onRelease={noop}
        onRemove={noop}
        onStep={noop}
      />
    );
    expect(filter.getByRole("combobox", { name: "Filter type" })).toBeTruthy();
    expect(filter.getByRole("slider", { name: "Filter cutoff" })).toBeTruthy();
    expect(filter.getByRole("slider", { name: "Filter Q" })).toBeTruthy();
    expect(filter.queryByRole("switch")).toBeNull();
    cleanup();

    const onChange = mock((_patch: unknown) => undefined);
    const pan = render(
      <NativeNodeBody
        node={{
          data: { pan: 0 },
          id: "p",
          position: { x: 0, y: 0 },
          type: "pan",
        }}
        onChange={onChange}
        onRelease={noop}
        onRemove={noop}
        onStep={noop}
      />
    );
    fireEvent.keyDown(pan.getByRole("slider", { name: "Pan" }), {
      key: "ArrowLeft",
    });
    expect(onChange).toHaveBeenCalledWith({ pan: -0.01 });
    cleanup();

    // A stored trim anywhere in the schema's range stays within the knob's.
    const gain = render(
      <NativeNodeBody
        node={{
          data: { gainDb: 18 },
          id: "g",
          position: { x: 0, y: 0 },
          type: "gain",
        }}
        onChange={onChange}
        onRelease={noop}
        onRemove={noop}
        onStep={noop}
      />
    );
    const knob = gain.getByRole("slider", { name: "Gain" });
    expect(Number(knob.getAttribute("aria-valuemax"))).toBeGreaterThanOrEqual(
      Number(knob.getAttribute("aria-valuenow"))
    );
  });
});

describe("ModuleKnob", () => {
  test("a stored value outside its range widens it, and a turn moves from that value", () => {
    const onChange = mock((_patch: unknown) => undefined);
    const filter = render(
      <NativeNodeBody
        node={{
          data: { frequency: 5, Q: 1, type: "lowpass" },
          id: "f",
          position: { x: 0, y: 0 },
          type: "filter",
        }}
        onChange={onChange}
        onRelease={noop}
        onRemove={noop}
        onStep={noop}
      />
    );
    const cutoff = filter.getByRole("slider", { name: "Filter cutoff" });
    expect(cutoff.getAttribute("aria-valuemin")).toBe("5");
    expect(cutoff.getAttribute("aria-valuenow")).toBe("5");
    fireEvent.keyDown(cutoff, { key: "ArrowUp" });
    expect(onChange).toHaveBeenLastCalledWith({
      frequency: Number((5 * (20_000 / 5) ** 0.01).toPrecision(12)),
    });
    cleanup();

    const node = (gainDb: number) => ({
      data: { gainDb },
      id: "g",
      position: { x: 0, y: 0 },
      type: "gain" as const,
    });
    const props = {
      onChange,
      onRelease: noop,
      onRemove: noop,
      onStep: noop,
    };
    const gain = render(<NativeNodeBody node={node(-60)} {...props} />);
    const knob = () => gain.getByRole("slider", { name: "Gain" });
    expect(knob().getAttribute("aria-valuemin")).toBe("-60");
    fireEvent.keyDown(knob(), { key: "ArrowUp" });
    expect(onChange).toHaveBeenLastCalledWith({ gainDb: -59.9 });

    // Turned back into range, the knob keeps its reach, so it never shifts
    // under a turn.
    gain.rerender(<NativeNodeBody node={node(-30)} {...props} />);
    expect(knob().getAttribute("aria-valuemin")).toBe("-60");
    expect(knob().getAttribute("aria-valuemax")).toBe("24");
  });
});

describe("NodePort", () => {
  /**
   * A patch on a real canvas whose nodes draw only their ports, so each
   * port counts its cables with React Flow's `useNodeConnections`.
   */
  function renderPorts(
    nodes: import("./flow-adapter").FlowNode[],
    edges: import("./flow-adapter").FlowEdge[]
  ) {
    const PortsOnly = ({
      type,
    }: {
      type: "merge" | "Compressor" | "station";
    }) => <moduleFrame.ModulePorts title={type} type={type} />;
    const view = render(
      <flow.ReactFlowProvider>
        <nodePort.FlowPortsRoot>
          <div style={{ height: 600, width: 800 }}>
            <flow.ReactFlow
              edges={edges}
              nodes={nodes}
              nodeTypes={{
                Compressor: () => <PortsOnly type="Compressor" />,
                merge: () => <PortsOnly type="merge" />,
                station: () => <PortsOnly type="station" />,
              }}
            />
          </div>
        </nodePort.FlowPortsRoot>
      </flow.ReactFlowProvider>
    );
    const port = (node: string, handle: string) =>
      view.container.querySelector(
        `.react-flow__handle[data-nodeid="${node}"][data-handleid="${handle}"]`
      ) as HTMLElement;
    return { port, view };
  }

  const at = { x: 0, y: 0 };
  const stations = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      data: {},
      id: `s${index}`,
      position: at,
      type: "station",
    }));
  const cablesInto = (
    target: string,
    handle: string,
    count: number,
    first = 0
  ) =>
    Array.from({ length: count }, (_, index) => ({
      id: `s${first + index}->${target}`,
      source: `s${first + index}`,
      sourceHandle: "out:audio:main",
      target,
      targetHandle: handle,
    }));
  const takes = (element: HTMLElement) => ({
    end: element.classList.contains("connectableend"),
    start: element.classList.contains("connectablestart"),
  });

  test("a Merge input accepts more than eight cables", () => {
    const merge = { data: {}, id: "mix", position: at, type: "merge" };
    const seven = renderPorts(
      [...stations(8), merge],
      cablesInto("mix", "in:audio:main", 7)
    );
    expect(takes(seven.port("mix", "in:audio:main"))).toEqual({
      end: true,
      start: true,
    });
    seven.view.unmount();

    const eight = renderPorts(
      [...stations(8), merge],
      cablesInto("mix", "in:audio:main", 8)
    );
    expect(takes(eight.port("mix", "in:audio:main"))).toEqual({
      end: true,
      start: true,
    });
    // An output takes any number.
    expect(takes(eight.port("mix", "out:audio:main")).start).toBe(true);
  });

  test("a Compressor key sums multiple cables", () => {
    const { port } = renderPorts(
      [
        ...stations(1),
        { data: {}, id: "comp", position: at, type: "Compressor" },
      ],
      cablesInto("comp", "in:sidechain:key", 1)
    );
    const key = port("comp", "in:sidechain:key");
    expect(key.dataset.kind).toBe("sidechain");
    expect(takes(key)).toEqual({ end: true, start: true });
    expect(takes(port("comp", "in:audio:main")).end).toBe(true);
  });

  test("while a cable is dragged, a port lights up or locks by the drag's verdict", () => {
    const input = catalogue.findPort("Compressor", "in", "audio", "main");
    if (!input) {
      throw new Error("Expected a Compressor input");
    }
    const props = { label: "Input", port: input, type: "Compressor" } as const;
    expect(
      moduleFrame.nodePortState({ ...props, cables: 0, hint: undefined })
    ).toEqual({
      className: "",
      isConnectableEnd: true,
      isConnectableStart: true,
      title: "Input",
    });
    expect(
      moduleFrame.nodePortState({ ...props, cables: 0, hint: { ok: true } })
    ).toMatchObject({ className: "node-port-accept", isConnectableEnd: true });
    // A verdict beats the count both ways: a drag may be refused by a
    // free port, and the count is what it was when the drag started.
    expect(
      moduleFrame.nodePortState({
        ...props,
        cables: 0,
        hint: {
          code: "self-loop",
          message: "A module can't feed itself",
          ok: false,
        },
      })
    ).toEqual({
      className: "node-port-locked",
      isConnectableEnd: false,
      isConnectableStart: true,
      title: "A module can't feed itself",
    });
  });
});
