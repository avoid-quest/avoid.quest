/**
 * Phone Layout
 *
 * Where a phone draws the patch. One nobody arranged stands in a column,
 * Speakers first and each node above what feeds it, so its cables run beside
 * the nodes and never behind one. One somebody arranged keeps its arrangement;
 * only its rows stand closer, as a node is lower here than a desktop's card.
 * Nothing here is saved until a node is moved.
 */

import { nodePorts } from "@/lib/node-graph/branches";
import {
  getNodeDefinition,
  isShipped,
  portHandleId,
} from "@/lib/node-graph/catalogue";
import type { NodePort } from "@/lib/node-graph/catalogue";
import type { GraphEdge, GraphNode, NodeGraph } from "@/lib/node-graph/schema";

import type { FlowRect, FlowViewport } from "./flow-adapter";

type Point = GraphNode["position"];
type Positions = ReadonlyMap<string, Point>;

/** A Station card's width, so that no arrangement overlaps sideways. */
export const PHONE_NODE_WIDTH = 240;
const NODE_HEIGHT = 52;
const PORT_HEIGHT = 36;
const ROW_GAP = 8;
/** Room for the cables beside a column, and between the two of a phone on its side. */
const CABLE_GAP = 96;
/** Desktop rows stand 190 px apart; here that is a node and its gap. */
const ROW_SCALE = 0.36;
/** The app's own places are whole steps of this. */
const STEP = { x: 8, y: 5 };

/** Play stays above 40 px on the glass and a name readable. */
const MIN_ZOOM = 0.8;
const MAX_ZOOM = 1.15;
const MARGIN = 12;

function toPhone({ x, y }: Point): Point {
  return { x, y: y * ROW_SCALE };
}

function fromPhone({ x, y }: Point): Point {
  return { x, y: y / ROW_SCALE };
}

/** The ports drawn: every output, the audio input, and any other input with a cable. */
export function phonePorts(
  node: GraphNode,
  edges: readonly GraphEdge[]
): NodePort[] {
  const { ship } = getNodeDefinition(node.type);
  return nodePorts(node, [...edges]).filter(
    (port) =>
      isShipped(port.ship ?? ship, "v1") &&
      (port.direction === "out" ||
        port.kind === "audio" ||
        edges.some(
          (edge) =>
            edge.target === node.id && edge.targetHandle === portHandleId(port)
        ))
  );
}

export function phoneNodeHeight(portCount: number): number {
  return Math.max(NODE_HEIGHT, portCount * PORT_HEIGHT);
}

const heightIn = (graph: NodeGraph, node: GraphNode) =>
  phoneNodeHeight(phonePorts(node, graph.edges).length);

/** Whether a hand moved a node: a drag hardly ever ends on the app's own steps. */
export function isArranged({ nodes }: Pick<NodeGraph, "nodes">): boolean {
  return nodes.some(
    ({ position: { x, y } }) => x % STEP.x !== 0 || y % STEP.y !== 0
  );
}

/** Nobody's arrangement again. On a desktop each node moves by 4 px at most. */
export function withoutArrangement(graph: NodeGraph): NodeGraph {
  return {
    ...graph,
    nodes: graph.nodes.map((node) => ({
      ...node,
      position: {
        x: Math.round(node.position.x / STEP.x) * STEP.x,
        y: Math.round(node.position.y / STEP.y) * STEP.y,
      },
    })),
  };
}

/** Each output and then what feeds it, a node once all it feeds is placed, loose ones last. */
export function signalOrder({ nodes, edges }: NodeGraph): GraphNode[] {
  const byPlace = nodes.toSorted(
    (a, b) => a.position.x - b.position.x || a.position.y - b.position.y
  );
  const feeds = (node: GraphNode) =>
    edges.filter((edge) => edge.source === node.id).map((edge) => edge.target);
  const targets = new Map(byPlace.map((node) => [node, feeds(node)]));
  const placed = new Map<string, GraphNode>();
  const place = (node: GraphNode) => {
    placed.set(node.id, node);
    for (const [source, to] of targets) {
      if (
        !placed.has(source.id) &&
        to.includes(node.id) &&
        to.every((id) => placed.has(id))
      ) {
        place(source);
      }
    }
  };
  const starts = [
    ...byPlace.filter(
      ({ type }) => getNodeDefinition(type).category === "output"
    ),
    ...byPlace.filter((node) => targets.get(node)?.length === 0),
    // A modulator fed by what it turns goes round in a circle.
    ...byPlace,
  ];
  for (const node of starts) {
    if (!placed.has(node.id)) {
      place(node);
    }
  }
  return [...placed.values()];
}

export type PhoneLayout = {
  /** The nodes and the cables beside them. */
  box: FlowRect;
  isTidy: boolean;
  positions: Positions;
};

function boxAround(graph: NodeGraph, positions: Positions): FlowRect {
  const places = graph.nodes.map((node) => ({
    bottom: (positions.get(node.id)?.y ?? 0) + heightIn(graph, node),
    ...(positions.get(node.id) ?? { x: 0, y: 0 }),
  }));
  const x = Math.min(...places.map((place) => place.x));
  const y = Math.min(...places.map((place) => place.y));
  const right = Math.max(...places.map((place) => place.x)) + PHONE_NODE_WIDTH;
  return {
    height: Math.max(...places.map((place) => place.bottom)) - y,
    width: right - x + CABLE_GAP,
    x,
    y,
  };
}

/** `isSideways`: a phone on its side has the width for two columns, their cables between them. */
export function phoneLayout(
  graph: NodeGraph,
  isSideways: boolean
): PhoneLayout {
  if (isArranged(graph)) {
    const positions = new Map(
      graph.nodes.map((node) => [node.id, toPhone(node.position)])
    );
    return { box: boxAround(graph, positions), isTidy: false, positions };
  }
  const positions = new Map<string, Point>();
  const ordered = signalOrder(graph);
  const rows = isSideways ? Math.ceil(ordered.length / 2) : ordered.length;
  let y = 0;
  for (const [index, node] of ordered.entries()) {
    const isSecond = index >= rows;
    y = index === rows ? 0 : y;
    positions.set(node.id, {
      x: isSecond ? PHONE_NODE_WIDTH + CABLE_GAP * 1.5 : 0,
      y,
    });
    y += heightIn(graph, node) + ROW_GAP;
  }
  return { box: boxAround(graph, positions), isTidy: true, positions };
}

/** What a drop saves: its place, and in a column every other node's too, which are the person's from now on. */
export function placedByHand(
  layout: PhoneLayout,
  dropped: Positions
): Map<string, Point> {
  return new Map(
    [...(layout.isTidy ? layout.positions : []), ...dropped].map(
      ([id, position]) => [id, fromPhone(position)]
    )
  );
}

export type PortSides = ReadonlySet<`${"in" | "out"} ${string}`>;

/** The sides ports are on, by where their cables go: left if all of them go there, else right. */
export function leftPorts(graph: NodeGraph, positions: Positions): PortSides {
  const xOf = (id: string) => positions.get(id)?.x ?? 0;
  const areLeft = (ids: string[], x: number) =>
    ids.length > 0 && ids.every((id) => xOf(id) + PHONE_NODE_WIDTH < x);
  return new Set(
    graph.nodes.flatMap(({ id }) => {
      const from = graph.edges.filter((edge) => edge.target === id);
      const to = graph.edges.filter((edge) => edge.source === id);
      return [
        ...(areLeft(
          from.map((edge) => edge.source),
          xOf(id)
        )
          ? [`in ${id}` as const]
          : []),
        ...(areLeft(
          to.map((edge) => edge.target),
          xOf(id)
        )
          ? [`out ${id}` as const]
          : []),
      ];
    })
  );
}

/**
 * The view of a patch on a phone, from its top. `isWhole` shows all of it
 * however small; else it stays big enough for a finger and one pans.
 */
export function phoneView(
  box: FlowRect,
  { width, height }: { height: number; width: number },
  isWhole = false
): FlowViewport {
  const zoom = Math.max(
    isWhole ? 0 : MIN_ZOOM,
    Math.min(
      MAX_ZOOM,
      (width - 2 * MARGIN) / box.width,
      (height - 2 * MARGIN) / box.height
    )
  );
  const spare = (width - box.width * zoom) / 2;
  return {
    x: Math.max(MARGIN, spare) - box.x * zoom,
    y: MARGIN - box.y * zoom,
    zoom,
  };
}
