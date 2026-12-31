/** biome-ignore-all lint/performance/noJsxPropsBind: test harnesses pass inline handlers */
import { afterEach, beforeAll, describe, expect, mock, test } from "bun:test";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { JSDOM } from "jsdom";

import { createNodeEffectConfig } from "@/lib/node-graph/catalogue";
import { compile } from "@/lib/node-graph/compile";
import { nodeGraphSchema } from "@/lib/node-graph/schema";
import type { NodeGraph, NodeGraphInput } from "@/lib/node-graph/schema";
import { forgetLocalFileUrls, localFileRadio } from "@/lib/node-graph/sources";
import {
  AUDIO_IN_HANDLE,
  AUDIO_OUT_HANDLE,
  buildNodeGraphFromTemplate,
  KEY_IN_HANDLE,
  SPEAKERS_NODE_ID,
} from "@/lib/node-graph/templates";
import {
  resetAllPlaybackRuntime,
  setPlaybackChannelRuntime,
} from "@/lib/stores/playback-runtime-store";
import { present, standIn } from "@/lib/test-values";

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
  CustomEvent: dom.window.CustomEvent,
  cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
  document: dom.window.document,
  Element: dom.window.Element,
  fetch: () => Promise.reject(new Error("offline")),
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
const { cleanup, fireEvent, render, within } =
  await import("@testing-library/react");

let NodeRack: (typeof import("./node-rack"))["NodeRack"];
let NodeActionsProvider: (typeof import("./node-actions"))["NodeActionsProvider"];

beforeAll(async () => {
  ({ NodeRack } = await import("./node-rack"));
  ({ NodeActionsProvider } = await import("./node-actions"));
});

afterEach(() => {
  cleanup();
  resetAllPlaybackRuntime();
  inspectNode.mockClear();
  revealNode.mockClear();
});

const position = { x: 0, y: 0 };
const noop = () => undefined;
const asyncNoop = () => Promise.resolve();

type NodeInput = NodeGraphInput["nodes"][number];

function station(id: string, name: string, enabled = true): NodeInput {
  return {
    data: {
      radio: {
        enabled,
        id,
        name,
        streamUrl: `https://radio.example/${id}.mp3`,
      },
    },
    id,
    position,
    type: "station",
  };
}

function cable(source: string, target: string) {
  return {
    id: `${source}->${target}`,
    source,
    sourceHandle: AUDIO_OUT_HANDLE,
    target,
    targetHandle: AUDIO_IN_HANDLE,
  };
}

function keyCable(source: string, target: string) {
  return {
    ...cable(source, target),
    id: `${source}~>${target}`,
    targetHandle: KEY_IN_HANDLE,
  };
}

/**
 * KEXP straight to Speakers, NTS through a Delay, FIP with no cable out and
 * a hidden station still wired in.
 */
function buildGraph(): NodeGraph {
  return nodeGraphSchema.parse({
    edges: [
      cable("kexp", SPEAKERS_NODE_ID),
      cable("nts", "nts-delay"),
      cable("nts-delay", SPEAKERS_NODE_ID),
      cable("hidden", SPEAKERS_NODE_ID),
    ],
    nodes: [
      station("kexp", "KEXP"),
      station("nts", "NTS 1"),
      {
        data: { effect: createNodeEffectConfig("Delay", "nts-delay") },
        id: "nts-delay",
        position,
        type: "Delay",
      },
      station("fip", "FIP"),
      station("hidden", "Hidden FM", false),
      { data: {}, id: SPEAKERS_NODE_ID, position, type: "speakers" },
    ],
    version: 3,
    viewport: { x: 0, y: 0, zoom: 1 },
  } satisfies NodeGraphInput);
}

const inspectNode = mock((_nodeId: string) => undefined);
const revealNode = mock((_nodeId: string) => undefined);

/** A saved station's menu button, "Options for KEXP". */
const STATION_MENU = /^Options for/u;
const REPICK_ROW = /Pick the file again/u;

const actions: NodeActions = {
  fillSource: asyncNoop,
  fillStation: asyncNoop,
  fillStationFromUrl: () => Promise.resolve(null),
  handleDeleteRadio: noop,
  handleEditRadio: noop,
  handleSaveSessionRadio: noop,
  handleToggleRadio: asyncNoop,
  inspectNode,
  radios: [],
  removeNode: noop,
  revealNode,
  saveDiscoveredStation: noop,
  selectDiscoveredForStation: noop,
  swapEffect: noop,
};

function renderRack(graph: NodeGraph) {
  const controls = {
    setPlaying: mock((_nodeId: string, _playing: boolean) => Promise.resolve()),
    setVolume: mock((_nodeId: string, _volume: number) => undefined),
    toggleMute: mock((_nodeId: string) => undefined),
  };
  const client = new QueryClient({
    defaultOptions: { queries: { enabled: false, retry: false } },
  });
  const view = render(
    <QueryClientProvider client={client}>
      <NodeActionsProvider value={actions}>
        <NodeRack controls={controls} graph={graph} />
      </NodeActionsProvider>
    </QueryClientProvider>
  );
  return { controls, view };
}

describe("NodeRack", () => {
  test("lists one row per lane from the compiled plan, grouped by output", () => {
    const graph = buildGraph();
    const plan = compile(graph);
    const { view } = renderRack(graph);

    const direct = view.getByRole("list", { name: "To Speakers" });
    const unwired = view.getByRole("list", { name: "Not connected" });
    const laneRows = [
      ...within(direct).getAllByRole("listitem"),
      ...within(unwired).getAllByRole("listitem"),
    ];

    expect(plan.lanes.size).toBe(3);
    expect(
      laneRows.map((row) =>
        row.querySelector("[data-node-id]")?.getAttribute("data-node-id")
      )
    ).toEqual(
      [...plan.lanes.keys()].filter((id) => id !== "fip").concat("fip")
    );
    expect(within(direct).getByText("KEXP")).toBeTruthy();
    expect(within(direct).getByText("NTS 1")).toBeTruthy();
    expect(within(unwired).getByText("FIP")).toBeTruthy();
    // The Delay lowered into NTS's lane shows as a chip on its row.
    expect(within(direct).getByText("Delay")).toBeTruthy();
    // A hidden station has no lane: it is listed apart, with no controls.
    const hidden = view.getByRole("list", { name: "Hidden" });
    expect(within(hidden).getByText("Hidden FM")).toBeTruthy();
    fireEvent.click(
      within(hidden).getByRole("button", { name: "Hidden FM settings" })
    );
    expect(inspectNode).toHaveBeenCalledWith("hidden");
    expect(view.queryByRole("button", { name: "Play Hidden FM" })).toBeNull();
  });

  test("lists an Audio input lane next to the Stations, grouped by its outputs", () => {
    const graph = nodeGraphSchema.parse({
      edges: [
        cable("kexp", SPEAKERS_NODE_ID),
        cable("mic", SPEAKERS_NODE_ID),
        cable("mic", "desk"),
      ],
      nodes: [
        station("kexp", "KEXP"),
        {
          data: { deviceId: "mic", deviceLabel: "Desk mic" },
          id: "mic",
          position,
          type: "deviceIn",
        },
        {
          data: { deviceId: "usb", deviceLabel: "USB interface" },
          id: "desk",
          position,
          type: "deviceOut",
        },
        { data: {}, id: SPEAKERS_NODE_ID, position, type: "speakers" },
      ],
      version: 3,
    } satisfies NodeGraphInput);
    const { controls, view } = renderRack(graph);

    const both = view.getByRole("list", {
      name: "To USB interface and Speakers",
    });
    fireEvent.click(
      within(both).getByRole("button", { name: "Go live Desk mic" })
    );
    expect(controls.setPlaying).toHaveBeenLastCalledWith("mic", true);
    fireEvent.keyDown(
      within(both).getByRole("slider", { name: "Volume Desk mic" }),
      { key: "ArrowLeft" }
    );
    expect(controls.setVolume).toHaveBeenLastCalledWith("mic", 0.99);
    // An input is no saved station: no station menu on its row.
    expect(
      within(both).queryByRole("button", { name: STATION_MENU })
    ).toBeNull();
    expect(view.getByRole("list", { name: "To Speakers" })).toBeTruthy();
  });

  test("every Station's play and volume are reachable by role", () => {
    const graph = buildGraph();
    const plan = compile(graph);
    setPlaybackChannelRuntime("n:nts", () => ({ isPlaying: true }));
    const { controls, view } = renderRack(graph);

    for (const lane of plan.lanes.values()) {
      const { name } = lane.radio;
      const playing = lane.id === "nts";
      fireEvent.click(
        view.getByRole("button", {
          name: `${playing ? "Pause" : "Play"} ${name}`,
        })
      );
      expect(controls.setPlaying).toHaveBeenLastCalledWith(lane.id, !playing);

      const volume = view.getByRole("slider", { name: `Volume ${name}` });
      expect(volume.getAttribute("aria-valuetext")).toBe("100%");
      fireEvent.keyDown(volume, { key: "ArrowLeft" });
      expect(controls.setVolume).toHaveBeenLastCalledWith(lane.id, 0.99);

      fireEvent.click(view.getByRole("button", { name: `Mute ${name}` }));
      expect(controls.toggleMute).toHaveBeenLastCalledWith(lane.id);
    }
    expect(controls.setPlaying).toHaveBeenCalledTimes(plan.lanes.size);
  });

  test("every lane row has its compact strip: meter, M and S, pan, and its full strip a click away", () => {
    const graph = buildGraph();
    const plan = compile(graph);
    const { controls, view } = renderRack(graph);

    for (const lane of plan.lanes.values()) {
      const { name } = lane.radio;
      const row = present(
        view
          .getAllByRole("listitem")
          .find(
            (item) =>
              item
                .querySelector("[data-node-id]")
                ?.getAttribute("data-node-id") === lane.id
          )
      );
      expect(row.querySelector('[data-slot="strip-meter"]')).toBeTruthy();
      expect(within(row).getByRole("button", { name: `Solo ${name}` }));
      expect(within(row).getByRole("slider", { name: `Pan ${name}` }));

      fireEvent.click(
        within(row).getByRole("button", { name: `Mute ${name}` })
      );
      expect(controls.toggleMute).toHaveBeenLastCalledWith(lane.id);
      expect(
        within(row).queryByRole("button", { name: `Mute channel ${name}` })
      ).toBeNull();
      fireEvent.click(
        within(row).getByRole("button", { name: `Channel strip of ${name}` })
      );
      expect(inspectNode).toHaveBeenLastCalledWith(lane.id);
    }
  });

  test("a lane's FX chip opens the inspector for that effect", () => {
    const { view } = renderRack(buildGraph());

    fireEvent.click(view.getByRole("button", { name: "Delay settings" }));

    expect(inspectNode).toHaveBeenCalledTimes(1);
    expect(inspectNode).toHaveBeenCalledWith("nts-delay");
  });

  test("a Merge in a lane is a plain tag, not a settings button", () => {
    const graph = buildGraph();
    const { view } = renderRack(
      nodeGraphSchema.parse({
        ...graph,
        edges: [
          ...graph.edges.filter((edge) => edge.source !== "kexp"),
          cable("kexp", "mix"),
          cable("mix", SPEAKERS_NODE_ID),
        ],
        nodes: [
          ...graph.nodes,
          { data: {}, id: "mix", position, type: "merge" },
        ],
      })
    );

    expect(view.getByText("Merge")).toBeTruthy();
    expect(view.queryByRole("button", { name: "Merge settings" })).toBeNull();
    expect(view.getByRole("button", { name: "Delay settings" })).toBeTruthy();
  });

  test("a keyed FX chip names the station that keys it", () => {
    const { view } = renderRack(
      buildNodeGraphFromTemplate("duck", {
        saved: [
          {
            enabled: true,
            id: "kexp",
            name: "KEXP",
            streamUrl: "https://radio.example/kexp.mp3",
          },
          {
            enabled: true,
            id: "r4",
            name: "BBC Radio 4",
            streamUrl: "https://radio.example/r4.mp3",
          },
        ],
      })
    );

    const chip = view.getByRole("button", {
      name: "Compressor settings, keyed by BBC Radio 4",
    });
    expect(chip.getAttribute("title")).toBe("Keyed by BBC Radio 4");
  });

  test("a keyed FX chip names every station keying it, through a Filter too", () => {
    const { view } = renderRack(
      nodeGraphSchema.parse({
        edges: [
          cable("kexp", "comp"),
          cable("comp", SPEAKERS_NODE_ID),
          // Two stations into one Filter make it a point of its own.
          cable("r4", "tone"),
          cable("ws", "tone"),
          cable("tone", SPEAKERS_NODE_ID),
          keyCable("tone", "comp"),
          cable("nts", SPEAKERS_NODE_ID),
          keyCable("nts", "comp"),
        ],
        nodes: [
          station("kexp", "KEXP"),
          station("r4", "BBC Radio 4"),
          station("ws", "World Service"),
          station("nts", "NTS 1"),
          {
            data: {
              effect: {
                ...createNodeEffectConfig("Compressor", "comp"),
                enabled: true,
              },
            },
            id: "comp",
            position,
            type: "Compressor",
          },
          { data: {}, id: "tone", position, type: "filter" },
          { data: {}, id: SPEAKERS_NODE_ID, position, type: "speakers" },
        ],
        version: 3,
      } satisfies NodeGraphInput)
    );

    const chip = view.getByRole("button", {
      name: "Compressor settings, keyed by BBC Radio 4, World Service, NTS 1",
    });
    expect(chip.getAttribute("title")).toBe(
      "Keyed by BBC Radio 4, World Service, NTS 1"
    );
  });

  test("a key from inside a Loop's feedback path names the stations feeding it", () => {
    const { view } = renderRack(
      nodeGraphSchema.parse({
        edges: [
          cable("kexp", "comp"),
          cable("comp", SPEAKERS_NODE_ID),
          cable("r4", "tone"),
          cable("ws", "tone"),
          cable("tone", SPEAKERS_NODE_ID),
          // Tone feeds itself back through the Loop, and keys the Compressor.
          cable("tone", "echo"),
          cable("echo", "tone"),
          keyCable("tone", "comp"),
        ],
        nodes: [
          station("kexp", "KEXP"),
          station("r4", "BBC Radio 4"),
          station("ws", "World Service"),
          {
            data: {
              effect: {
                ...createNodeEffectConfig("Compressor", "comp"),
                enabled: true,
              },
            },
            id: "comp",
            position,
            type: "Compressor",
          },
          { data: {}, id: "tone", position, type: "filter" },
          { data: {}, id: "echo", position, type: "loop" },
          { data: {}, id: SPEAKERS_NODE_ID, position, type: "speakers" },
        ],
        version: 3,
      } satisfies NodeGraphInput)
    );

    expect(
      view.getByRole("button", {
        name: "Compressor settings, keyed by BBC Radio 4, World Service",
      })
    ).toBeTruthy();
  });

  test("shared upstream routes discover station names once per endpoint", () => {
    const nodes: NodeInput[] = [
      station("source", "Shared station"),
      station("other", "Other station"),
      {
        data: {
          effect: {
            ...createNodeEffectConfig("Compressor", "comp"),
            enabled: true,
          },
        },
        id: "comp",
        position,
        type: "Compressor",
      },
      { data: {}, id: SPEAKERS_NODE_ID, position, type: "speakers" },
    ];
    const edges: NodeGraphInput["edges"] = [];
    let previous = "source";
    for (let layer = 0; layer < 18; layer += 1) {
      const merged = `merge-${layer}`;
      for (const suffix of ["a", "b"]) {
        const id = `${layer}-${suffix}`;
        nodes.push({ data: {}, id, position, type: "pan" });
        edges.push(cable(previous, id), cable(id, merged));
      }
      nodes.push({ data: {}, id: merged, position, type: "merge" });
      previous = merged;
    }
    edges.push(
      cable(previous, SPEAKERS_NODE_ID),
      keyCable(previous, "comp"),
      cable("other", "comp"),
      cable("comp", SPEAKERS_NODE_ID)
    );
    const graph = nodeGraphSchema.parse({ edges, nodes, version: 3 });
    expect(compile(graph).issues).toEqual([]);
    const source = graph.nodes.find((node) => node.id === "source");
    if (source?.type !== "station" || !source.data.radio) {
      throw new Error("Missing station fixture");
    }
    const name = mock(() => "Shared station");
    Object.defineProperty(source.data.radio, "name", { get: name });
    const { view } = renderRack(graph);
    expect(
      view.getByRole("button", {
        name: "Compressor settings, keyed by Shared station",
      })
    ).toBeTruthy();
    // Count reads instead of asserting wall-clock time: the old traversal reads
    // the same leaf once for each of 2^18 paths through this valid graph.
    expect(name.mock.calls.length).toBeLessThan(1000);
  });

  test("a key on a switched-off FX names no station, as its cable reads idle", () => {
    const graph = buildNodeGraphFromTemplate("duck", {
      saved: [
        {
          enabled: true,
          id: "kexp",
          name: "KEXP",
          streamUrl: "https://radio.example/kexp.mp3",
        },
        {
          enabled: true,
          id: "r4",
          name: "BBC Radio 4",
          streamUrl: "https://radio.example/r4.mp3",
        },
      ],
    });
    const { view } = renderRack(
      standIn<typeof graph>({
        ...graph,
        nodes: graph.nodes.map((node) => {
          const { effect } = node.data as { effect?: { enabled: boolean } };
          return effect
            ? { ...node, data: { effect: { ...effect, enabled: false } } }
            : node;
        }),
      })
    );

    const chip = view.getByRole("button", { name: "Compressor settings" });
    expect(chip.getAttribute("title")).toBeNull();
  });

  test("shows graph issues even when an invalid path compiles no lanes", () => {
    const graph = nodeGraphSchema.parse({
      edges: [cable("Delay", "Delay")],
      nodes: [
        { data: {}, id: "empty", position, type: "station" },
        {
          data: { effect: createNodeEffectConfig("Delay", "Delay") },
          id: "Delay",
          position,
          type: "Delay",
        },
        { id: SPEAKERS_NODE_ID, position, type: "speakers" },
      ],
      version: 3,
    });
    const plan = compile(graph);
    const { view } = renderRack(graph);
    expect(plan.lanes.size).toBe(0);
    expect(plan.issues.length).toBeGreaterThan(0);
    for (const issue of plan.issues) {
      expect(view.getAllByText(issue.message).length).toBeGreaterThan(0);
    }
    fireEvent.click(view.getByRole("button", { name: "Delay settings" }));
    expect(inspectNode).toHaveBeenCalledWith("Delay");
  });

  test("an empty patch points at the search", () => {
    const { view } = renderRack(
      nodeGraphSchema.parse({
        edges: [],
        nodes: [{ data: {}, id: SPEAKERS_NODE_ID, position, type: "speakers" }],
        version: 3,
        viewport: { x: 0, y: 0, zoom: 1 },
      } satisfies NodeGraphInput)
    );

    expect(view.getByText("Search to add a station")).toBeTruthy();
  });

  test("a File to pick again after a reload opens its settings from the Rack", () => {
    forgetLocalFileUrls();
    const { view } = renderRack(
      nodeGraphSchema.parse({
        edges: [cable("tone", SPEAKERS_NODE_ID)],
        nodes: [
          {
            data: {
              radio: localFileRadio("tone", {
                displayName: "tone",
                duration: 10,
                fileName: "tone.wav",
                fileSize: 100,
                mimeType: "audio/wav",
                objectUrl: "blob:https://radio.test/tone",
              }),
            },
            id: "tone",
            position,
            type: "file",
          },
          { data: {}, id: SPEAKERS_NODE_ID, position, type: "speakers" },
        ],
        version: 3,
        viewport: { x: 0, y: 0, zoom: 1 },
      } satisfies NodeGraphInput)
    );

    fireEvent.click(view.getByRole("button", { name: REPICK_ROW }));
    expect(inspectNode.mock.calls).toEqual([["tone"]]);
  });
});
