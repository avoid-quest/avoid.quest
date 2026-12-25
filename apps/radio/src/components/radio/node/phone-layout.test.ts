import { describe, expect, test } from "bun:test";

import type { Radio } from "@/lib/audio";
import {
  connectNodes,
  duplicateNodes,
  moveNodes,
} from "@/lib/node-graph/graph-edits";
import { addPaletteNode } from "@/lib/node-graph/palette";
import { nodeGraphSchema } from "@/lib/node-graph/schema";
import type { NodeGraph, NodeType } from "@/lib/node-graph/schema";
import {
  buildNodeGraphFromTemplate,
  buildStationPatch,
  NODE_TEMPLATE_IDS,
} from "@/lib/node-graph/templates";

import {
  isArranged,
  leftPorts,
  PHONE_NODE_WIDTH,
  phoneLayout,
  phoneView,
  placedByHand,
  signalOrder,
  withoutArrangement,
} from "./phone-layout";

const stations = Array.from({ length: 11 }, (_, index): Radio => ({
  enabled: true,
  id: `s${index}`,
  name: `Station ${index}`,
  order: index,
  streamUrl: `https://radio.example/${index}.mp3`,
}));
const patchOf = (count: number) =>
  buildStationPatch(stations.slice(0, count).map((radio) => ({ radio })));

/** Adds `type` in the spot the app picks. */
function plus(graph: NodeGraph, type: NodeType) {
  const added = addPaletteNode(graph, {
    id: type,
    kind: "node",
    name: type,
    section: "fx",
    type,
  });
  if (!added.nodeId) {
    throw new Error(added.message ?? `no ${type}`);
  }
  return { graph: added.graph, id: added.nodeId };
}

const wire = (graph: NodeGraph, source: string, target: string) =>
  connectNodes(graph, {
    source,
    sourceHandle: "out:audio:main",
    target,
    targetHandle: "in:audio:main",
  });

const ADDED = [
  "station",
  "platform",
  "file",
  "deviceIn",
  "deviceOut",
  "merge",
  "filter",
  "compressor",
  "fxComposite",
  "lfo",
] as const;

describe("whether a hand arranged a patch", () => {
  test.each(NODE_TEMPLATE_IDS)("nobody arranged the template %s", (id) => {
    for (const count of [0, 1, 2, 3, 8, 9, 10, 11]) {
      const graph = buildNodeGraphFromTemplate(id, {
        saved: stations.slice(0, count),
      });
      expect(isArranged(graph)).toBe(false);
    }
  });

  test("nor one the app added nodes to, one after the other", () => {
    for (const start of [
      patchOf(3),
      patchOf(10),
      buildNodeGraphFromTemplate("blank"),
      buildNodeGraphFromTemplate("duck", { saved: stations }),
    ]) {
      let graph = start;
      for (const type of ADDED) {
        graph = plus(graph, type).graph;
        expect([type, isArranged(graph)]).toEqual([type, false]);
      }
      const [first] = graph.nodes;
      expect(isArranged(duplicateNodes(graph, [first?.id ?? ""]).graph)).toBe(
        false
      );
    }
  });

  test("a drag did, until it is tidied up, which a desktop hardly shows", () => {
    const graph = moveNodes(
      patchOf(3),
      new Map([["src-s1", { x: 311.4, y: 77.3 }]])
    );
    expect(isArranged(graph)).toBe(true);
    const tidied = withoutArrangement(graph);
    expect(isArranged(tidied)).toBe(false);
    for (const [index, { position }] of tidied.nodes.entries()) {
      const before = graph.nodes[index]?.position ?? { x: 0, y: 0 };
      expect(Math.abs(position.x - before.x)).toBeLessThanOrEqual(4);
      expect(Math.abs(position.y - before.y)).toBeLessThanOrEqual(4);
    }
  });
});

describe("the column", () => {
  test("starts with Speakers, and each node stands above what feeds it", () => {
    let graph = buildNodeGraphFromTemplate("duck", { saved: stations });
    const loose = plus(graph, "delay");
    ({ graph } = loose);
    const order = signalOrder(graph).map((node) => node.id);
    expect(order).toEqual(["speakers", "duck", "src-s0", "src-s1", loose.id]);
    for (const edge of graph.edges) {
      expect(order.indexOf(edge.source)).toBeGreaterThan(
        order.indexOf(edge.target)
      );
    }
  });

  test("a chain without an output keeps its order, too", () => {
    const delay = plus(patchOf(1), "delay");
    const graph = wire({ ...delay.graph, edges: [] }, "src-s0", delay.id);
    expect(signalOrder(graph).map((node) => node.id)).toEqual([
      "speakers",
      delay.id,
      "src-s0",
    ]);
  });

  test("nodes that go round in a circle are all there, once", () => {
    const graph = nodeGraphSchema.parse({
      edges: [
        ["a", "out:audio:main", "f", "in:audio:main"],
        ["f", "out:control:main", "a", "in:control:parameter"],
      ].map(([source, sourceHandle, target, targetHandle]) => ({
        id: `${source}-${target}`,
        source,
        sourceHandle,
        target,
        targetHandle,
      })),
      nodes: [
        ["a", "station"],
        ["f", "follower"],
        ["speakers", "speakers"],
      ].map(([id, type]) => ({
        data: type === "station" ? { radio: null } : {},
        id,
        position: { x: 0, y: 0 },
        type,
      })),
      version: 2,
    });
    expect(
      signalOrder(graph)
        .map((node) => node.id)
        .sort()
    ).toEqual(["a", "f", "speakers"]);
  });

  test("no node covers another, and a phone on its side has two of them", () => {
    const graph = patchOf(10);
    const upright = [...phoneLayout(graph, false).positions.values()];
    expect(new Set(upright.map(({ x }) => x))).toEqual(new Set([0]));
    expect(upright.map(({ y }) => y)).toEqual(
      upright.map((_, index) => index * 60)
    );

    const sideways = [...phoneLayout(graph, true).positions.values()];
    const [left = 0, right = 0] = [...new Set(sideways.map(({ x }) => x))];
    expect(right).toBeGreaterThan(left + PHONE_NODE_WIDTH);
    expect(sideways.filter(({ x }) => x === left)).toHaveLength(6);
    expect(Math.max(...sideways.map(({ y }) => y))).toBe(300);
  });

  test("a node with many ports is higher, so that each can be hit", () => {
    const split = plus(patchOf(1), "fxComposite");
    const { box, positions } = phoneLayout(split.graph, false);
    expect(box.height - (positions.get(split.id)?.y ?? 0)).toBeGreaterThan(90);
  });
});

describe("an arrangement", () => {
  const arranged = moveNodes(
    patchOf(3),
    new Map([["speakers", { x: 480.5, y: 190 }]])
  );

  test("stays, with its rows closer together", () => {
    const { isTidy, positions } = phoneLayout(arranged, false);
    expect(isTidy).toBe(false);
    expect(positions.get("speakers")?.x).toBe(480.5);
    const [first, second] = ["src-s0", "src-s1"].map(
      (id) => positions.get(id)?.y ?? 0
    );
    expect((second ?? 0) - (first ?? 0)).toBeGreaterThan(52);
    expect((second ?? 0) - (first ?? 0)).toBeLessThan(80);
  });

  test("made in the column, it is drawn as it was left, and no desktop card covers another", () => {
    const graph = patchOf(5);
    const layout = phoneLayout(graph, false);
    const dropped = new Map([["src-s2", { x: 40.5, y: 400 }]]);
    const next = moveNodes(graph, placedByHand(layout, dropped));

    const drawn = phoneLayout(next, false);
    expect(drawn.isTidy).toBe(false);
    for (const [id, place] of [...layout.positions, ...dropped]) {
      if (id !== "src-s2" || place.y === 400) {
        expect(drawn.positions.get(id)?.x).toBeCloseTo(place.x);
        expect(drawn.positions.get(id)?.y).toBeCloseTo(place.y);
      }
    }
    const rows = next.nodes
      .map((node) => node.position.y)
      .sort((a, b) => a - b);
    for (const [index, y] of rows.entries()) {
      expect(y - (rows[index - 1] ?? -Infinity)).toBeGreaterThan(150);
    }
  });

  test("in one, a node moved is the only one that moves", () => {
    const layout = phoneLayout(arranged, false);
    const dropped = new Map([["src-s0", { x: 9, y: 36 }]]);
    expect([...placedByHand(layout, dropped).keys()]).toEqual(["src-s0"]);
  });
});

test("ports face their cables: left when all of them go there, else right", () => {
  const graph = patchOf(2);
  const places = (speakers: number, first: number, second: number) =>
    new Map([
      ["speakers", { x: speakers, y: 0 }],
      ["src-s0", { x: first, y: 0 }],
      ["src-s1", { x: second, y: 0 }],
    ]);
  expect([...leftPorts(graph, places(480, 0, 0))]).toEqual(["in speakers"]);
  expect([...leftPorts(graph, places(0, 0, 0))]).toEqual([]);
  expect([...leftPorts(graph, places(0, 0, 400))]).toEqual(["out src-s1"]);
  expect([...leftPorts(graph, places(480, 0, 480))]).toEqual([]);
});

describe("the view", () => {
  const { box } = phoneLayout(patchOf(10), false);

  test("opens on ten stations and Speakers, from the top, at a finger's size", () => {
    for (const frame of [
      { height: 726, width: 390 },
      { height: 549, width: 375 },
    ]) {
      const view = phoneView(box, frame);
      // Play is 52 wide.
      expect(view.zoom * 52).toBeGreaterThan(41);
      expect(view.y).toBe(12);
      expect(view.y + box.height * view.zoom).toBeLessThan(frame.height);
      expect(view.x + box.width * view.zoom).toBeLessThan(frame.width);
    }
  });

  test("a longer patch opens on its top; asked for all of it, it shows all", () => {
    const long = { ...box, height: 2000 };
    const frame = { height: 549, width: 375 };
    expect(phoneView(long, frame).zoom).toBe(0.8);
    expect(phoneView(long, frame).y).toBe(12);
    expect(phoneView(long, frame, true).zoom * 2000).toBeLessThan(549);
  });
});
