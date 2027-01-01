import {
  branchBaseGain,
  branchBaseMuted,
  branchBasePan,
  branchName,
  branchTag,
  isSplitNode,
} from "@/lib/node-graph/branches";
import { getNodeDefinition, isShipped } from "@/lib/node-graph/catalogue";
import { laneChannelId } from "@/lib/node-graph/compile";
import type { Endpoint, EnginePlan, MergeRole } from "@/lib/node-graph/compile";
import { edgeLabel, nodeLabel } from "@/lib/node-graph/describe";
import {
  controlDepth,
  modulationParameters,
} from "@/lib/node-graph/modulation-parameters";
import type { Unapplied } from "@/lib/node-graph/modulation-runtime";
import { MODULATION_NODE_TYPES } from "@/lib/node-graph/modulation-schema";
import type { NodeSelection } from "@/lib/node-graph/node-store";
import {
  EFFECT_NODE_TYPES,
  isRadioSourceNode,
  NATIVE_NODE_TYPES,
} from "@/lib/node-graph/schema";
import type {
  GraphEdge,
  GraphNode,
  NodeGraph,
  NodeType,
} from "@/lib/node-graph/schema";
import { parseHandleId } from "@/lib/node-graph/validate";

import type { FlowAriaLabelConfig, FlowEdge, FlowNode } from "./flow-adapter";

type Point = { x: number; y: number };
type Size = { width: number; height: number };

export const DRAWN_NODE_TYPES: readonly NodeType[] = [
  ...MODULATION_NODE_TYPES,
  "speakers",
  "deviceOut",
  "station",
  "platform",
  "file",
  "deviceIn",
  "merge",
  ...NATIVE_NODE_TYPES,
  ...EFFECT_NODE_TYPES.filter((type) =>
    isShipped(getNodeDefinition(type).ship, "v1")
  ),
];

function isDrawn(node: GraphNode): boolean {
  return DRAWN_NODE_TYPES.includes(node.type);
}

export const NODE_ARIA_LABELS: Partial<FlowAriaLabelConfig> = {
  "edge.a11yDescription.default":
    "Press Enter or Space to select this cable, then I to insert a node into it or Delete to remove it.",
  "handle.ariaLabel": "Port",
  "node.a11yDescription.ariaLiveMessage": ({ direction, x, y }) =>
    `Moved the module ${direction} to ${Math.round(x)}, ${Math.round(y)}`,
  "node.a11yDescription.default":
    "Press Enter or Space to select this module, then the arrow keys to move it. C connects it, B bypasses an effect, Delete removes it and Escape cancels.",
};

export function pointerOf(event: MouseEvent | TouchEvent): Point {
  const point = "changedTouches" in event ? event.changedTouches[0] : event;
  return { x: point?.clientX ?? 0, y: point?.clientY ?? 0 };
}

export function dropTargetOf(
  event: MouseEvent | TouchEvent,
  pointer: Point = pointerOf(event),
  doc: Pick<Document, "elementFromPoint"> | undefined = globalThis.document
): Element | null {
  const below = doc?.elementFromPoint(pointer.x, pointer.y);
  if (below) {
    return below;
  }
  const { target } = event;
  // oxlint-disable-next-line typescript/consistent-type-assertions -- what can look for a parent is an element, in a frame's document too, where `instanceof` says no
  return target && "closest" in target ? (target as Element) : null;
}

export function facingPort(
  portElement: Element | null | undefined,
  from: { type: "source" | "target" }
): { handle: string | null; node: string | null } {
  const facing = from.type === "source" ? "target" : "source";
  return portElement?.classList.contains(facing)
    ? {
        handle: portElement.getAttribute("data-handleid"),
        node: portElement.getAttribute("data-nodeid"),
      }
    : { handle: null, node: null };
}

export function cableAt(
  canvas: Pick<ParentNode, "querySelectorAll"> | null,
  at: Point
): string | null {
  const wires =
    canvas?.querySelectorAll<SVGPathElement>(".react-flow__edge-interaction") ??
    [];
  return (
    [...wires]
      .findLast((wire) => wire.isPointInStroke(at))
      ?.closest(".react-flow__edge")
      ?.getAttribute("data-id") ?? null
  );
}

export function feedsOutput(
  graph: Pick<NodeGraph, "nodes" | "edges">,
  nodeId: string
): boolean {
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const seen = new Set<string>();
  const queue = [nodeId];
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    if (seen.has(id)) {
      continue;
    }
    seen.add(id);
    for (const edge of graph.edges) {
      if (
        edge.source !== id ||
        edge.muted ||
        parseHandleId(edge.targetHandle)?.kind !== "audio"
      ) {
        continue;
      }
      const target = byId.get(edge.target);
      if (target && getNodeDefinition(target.type).category === "output") {
        return true;
      }
      queue.push(edge.target);
    }
  }
  return false;
}

export function inputFeedback(
  graph: Pick<NodeGraph, "nodes" | "edges"> | null,
  nodeId: string
): { echoCancellation: boolean } | null {
  const node = graph?.nodes.find((entry) => entry.id === nodeId);
  return graph && node?.type === "deviceIn" && feedsOutput(graph, nodeId)
    ? { echoCancellation: node.data.echoCancellation }
    : null;
}

export type AudioInputNodeData = Extract<
  GraphNode,
  { type: "deviceIn" }
>["data"] & { feedsOutput: boolean };

export type OutputDeviceNodeData = Extract<
  GraphNode,
  { type: "deviceOut" }
>["data"];

export type MergeNodeData = { role: MergeRole | null; inputs: number };

export type BranchEdgeData = {
  baseGain: number;
  basePan: number;
  tag: string;
  name: string;
  gain: number;
  muted: boolean;
  pan: number;
  solo: boolean;
};

export type KeyEdgeData = { idle: string | null };

export type ControlEdgeData = {
  depth: number;
  label: string;
  muted: boolean;
  unapplied: Unapplied | null;
};

export const unappliedTag = (unapplied: Unapplied) =>
  unapplied.partly ? "partly applied" : "not applied";

const drawnNodes = new WeakMap<FlowNode, FlowNode>();
const baseNodes = new WeakMap<GraphNode, FlowNode>();
const drawnEdges = new WeakMap<GraphEdge, FlowEdge>();

function isPlain(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === Array.prototype;
}

function sameDrawn(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) {
    return true;
  }
  if (!(isPlain(a) && isPlain(b)) || Array.isArray(a) !== Array.isArray(b)) {
    return false;
  }
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && sameDrawn(a[key], b[key]))
  );
}

function reuseDrawn<K extends object, V>(
  drawn: WeakMap<K, V>,
  key: K,
  next: V
): V {
  const previous = drawn.get(key);
  if (previous !== undefined && sameDrawn(previous, next)) {
    return previous;
  }
  drawn.set(key, next);
  return next;
}

function mergeData(graph: NodeGraph, node: GraphNode): MergeNodeData {
  return {
    inputs: graph.edges.filter(
      (edge) =>
        edge.target === node.id &&
        parseHandleId(edge.targetHandle)?.kind === "audio"
    ).length,
    role: null,
  };
}

const NO_MERGE_ROLES: ReadonlyMap<string, MergeRole> = new Map();
const nodePresentations = new WeakMap<NodeGraph, FlowNode[]>();

function graphPresentation(graph: NodeGraph): FlowNode[] {
  const cached = nodePresentations.get(graph);
  if (cached) {
    return cached;
  }
  const nodes = graph.nodes.filter(isDrawn).map((node): FlowNode => {
    let data: FlowNode["data"] = node.data;
    if (node.type === "merge") {
      data = mergeData(graph, node);
    } else if (node.type === "deviceIn") {
      data = { ...node.data, feedsOutput: feedsOutput(graph, node.id) };
    }
    return reuseDrawn(baseNodes, node, {
      ariaLabel: nodeLabel(node),
      data,
      deletable: node.type !== "speakers",
      domAttributes: { "aria-roledescription": "audio module" },
      id: node.id,
      position: node.position,
      type: node.type,
    });
  });
  nodePresentations.set(graph, nodes);
  return nodes;
}

export function toFlowNodes(
  graph: NodeGraph,
  {
    selection,
    positions,
    measured,
    mergeRoles = NO_MERGE_ROLES,
    movable,
  }: {
    selection: NodeSelection;
    positions: ReadonlyMap<string, Point>;
    measured: ReadonlyMap<string, Size>;
    mergeRoles?: ReadonlyMap<string, MergeRole>;
    movable?: readonly string[] | undefined;
  }
): FlowNode[] {
  return graphPresentation(graph).map((node) =>
    reuseDrawn(drawnNodes, node, {
      ...node,
      data:
        node.type === "merge"
          ? { ...node.data, role: mergeRoles.get(node.id) ?? null }
          : node.data,
      draggable: movable?.includes(node.id) ?? true,
      measured: measured.get(node.id),
      position: positions.get(node.id) ?? node.position,
      selected: selection.nodes.includes(node.id),
    })
  );
}

type Mix = Pick<EnginePlan, "cables" | "dry" | "soloedOut">;

const NO_MIX: Mix = {
  cables: new Map(),
  dry: { cables: new Set(), meetings: new Map() },
  soloedOut: { branches: new Set(), sources: new Set() },
};

function isSilent(
  edge: GraphEdge,
  source: GraphNode | undefined,
  { dry, soloedOut }: Mix
): boolean {
  if (dry.cables.has(edge.id)) {
    return false;
  }
  if (edge.muted || edge.gain === 0 || soloedOut.branches.has(edge.id)) {
    return true;
  }
  return (
    isSplitNode(source) &&
    (branchBaseMuted(source, edge.sourceHandle) ||
      branchBaseGain(source, edge.sourceHandle) === 0)
  );
}

function liveNodeIds(
  graph: Pick<NodeGraph, "nodes" | "edges">,
  liveLanes: ReadonlySet<string>,
  mix: Mix = NO_MIX
): Set<string> {
  const live = new Set<string>();
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const queue = graph.nodes
    .filter(
      (node) =>
        (isRadioSourceNode(node) || node.type === "deviceIn") &&
        liveLanes.has(laneChannelId(node.id)) &&
        !mix.soloedOut.sources.has(node.id)
    )
    .map((node) => node.id);
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    if (live.has(id)) {
      continue;
    }
    live.add(id);
    const meeting = mix.dry.meetings.get(id);
    if (meeting !== undefined) {
      queue.push(meeting);
    }
    for (const edge of graph.edges) {
      if (
        edge.source === id &&
        !isSilent(edge, byId.get(id), mix) &&
        parseHandleId(edge.sourceHandle)?.kind === "audio" &&
        parseHandleId(edge.targetHandle)?.kind === "audio"
      ) {
        queue.push(edge.target);
      }
    }
  }
  return live;
}

function branchOf(
  source: GraphNode | undefined,
  edge: GraphEdge
): Pick<FlowEdge, "data" | "type"> | null {
  if (
    !isSplitNode(source) ||
    parseHandleId(edge.targetHandle)?.kind !== "audio"
  ) {
    return null;
  }
  const data: BranchEdgeData = {
    baseGain: branchBaseGain(source, edge.sourceHandle),
    basePan: branchBasePan(source, edge.sourceHandle),
    gain: edge.gain,
    muted: edge.muted,
    name: branchName(source, edge.sourceHandle),
    pan: edge.pan ?? 0,
    solo: edge.solo === true,
    tag: branchTag(source, edge.sourceHandle),
  };
  return { data, type: "branch" };
}

function keyOf(
  edge: GraphEdge,
  label: string,
  from: Endpoint | undefined,
  {
    live,
    liveLanes,
  }: { live: ReadonlySet<string>; liveLanes: ReadonlySet<string> },
  idleKeys: ReadonlyMap<string, string>
): Pick<FlowEdge, "ariaLabel" | "className" | "data" | "type"> {
  const idle = idleKeys.get(edge.id) ?? null;
  const data: KeyEdgeData = { idle };
  let className = "node-edge-key";
  if (idle) {
    className += " node-edge-key-idle";
  } else if (
    from?.kind === "lane"
      ? liveLanes.has(laneChannelId(from.id))
      : live.has(from?.id ?? edge.source)
  ) {
    className += " node-edge-key-live";
  }
  return {
    ariaLabel: idle ? `${label}, not keying: ${idle}` : label,
    className,
    data,
    type: "key",
  };
}

function controlOf(
  edge: GraphEdge,
  target: GraphNode | undefined,
  label: string,
  unappliedModulation: Readonly<Record<string, Unapplied>>
): Pick<FlowEdge, "ariaLabel" | "className" | "data" | "type"> {
  const unapplied = unappliedModulation[edge.id] ?? null;
  const parameters =
    target && edge.targetHandle === "in:control:parameter"
      ? modulationParameters(target)
      : [];
  const parameter = parameters.find(
    (entry) => entry.key === (edge.parameter ?? parameters[0]?.key)
  );
  const data: ControlEdgeData = {
    depth: controlDepth(edge),
    label:
      parameter?.label ??
      (edge.targetHandle.endsWith(":gate") ? "Gate" : "Control"),
    muted: edge.muted,
    unapplied,
  };
  return {
    ariaLabel: unapplied
      ? `${label}, ${unappliedTag(unapplied)}: ${unapplied.why}`
      : label,
    className: "node-edge-control",
    data,
    type: "control",
  };
}

export function toFlowEdges(
  graph: NodeGraph,
  {
    selection,
    liveLanes,
    idleKeys = new Map(),
    unappliedModulation = {},
    mix = NO_MIX,
    insertTarget = null,
  }: {
    selection: NodeSelection;
    liveLanes: ReadonlySet<string>;
    idleKeys?: ReadonlyMap<string, string>;
    unappliedModulation?: Readonly<Record<string, Unapplied>>;
    mix?: Mix;
    insertTarget?: string | null;
  }
): FlowEdge[] {
  const drawn = new Map(
    graph.nodes.filter(isDrawn).map((node) => [node.id, node])
  );
  const live = liveNodeIds(graph, liveLanes, mix);
  const keyFrom = new Map(
    [...mix.cables.values()]
      .filter((cable) => cable.kind === "key")
      .flatMap((cable) => cable.edges.map((id) => [id, cable.from] as const))
  );
  return graph.edges
    .filter((edge) => drawn.has(edge.source) && drawn.has(edge.target))
    .map((edge) => {
      const kind = parseHandleId(edge.targetHandle)?.kind;
      const label = edgeLabel(graph, edge);
      const flowEdge: FlowEdge = {
        ...branchOf(drawn.get(edge.source), edge),
        ariaLabel: label,
        className:
          live.has(edge.source) &&
          kind === "audio" &&
          !isSilent(edge, drawn.get(edge.source), mix)
            ? "node-edge-live"
            : undefined,
        ...(kind === "sidechain"
          ? keyOf(
              edge,
              label,
              keyFrom.get(edge.id),
              { live, liveLanes },
              idleKeys
            )
          : undefined),
        ...(kind === "control"
          ? controlOf(edge, drawn.get(edge.target), label, unappliedModulation)
          : undefined),
        domAttributes: { "aria-roledescription": "cable" },
        id: edge.id,
        selected: selection.edges.includes(edge.id),
        source: edge.source,
        sourceHandle: edge.sourceHandle,
        target: edge.target,
        targetHandle: edge.targetHandle,
      };
      if (edge.id === insertTarget) {
        flowEdge.className =
          `${flowEdge.className ?? ""} node-edge-insert`.trim();
      }
      return reuseDrawn(drawnEdges, edge, flowEdge);
    });
}
