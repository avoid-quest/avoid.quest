import {
  isEffectContainer,
  isContainerType,
  WRAPPER_PARAMETERS,
} from "@avoid.quest/media/opendaw";

import type { EffectConfig } from "@/lib/audio/effects/types";
import type { Radio } from "@/lib/audio/playback/types";
import { generateId } from "@/lib/types";

import {
  branchBaseGain,
  branchBaseMuted,
  branchBasePan,
  branchBaseSolo,
  isSplitNode,
} from "./branches";
import {
  createNodeEffectConfig,
  getNodeDefinition,
  isEffectNodeType,
  portHandleId,
} from "./catalogue";
import { compile, isRadioSourceLive, laneRoutes } from "./compile";
import type { EnginePlan } from "./compile";
import { compiledPlan } from "./compiled-plan";
import {
  connectionParameter,
  controlDepth,
  modulationParameters,
} from "./modulation-parameters";
import {
  isEffectNode,
  isNativeNode,
  isRadioSourceNode,
  isStripSource,
  MAX_EDGE_GAIN,
  stripForType,
  withEffect,
  withNodeData,
} from "./schema";
import type {
  EffectNode,
  EffectNodeType,
  GraphEdge,
  GraphNode,
  InputStrip,
  MediaStrip,
  NodeGraph,
  StripSourceNode,
  TrackSearchPlatform,
} from "./schema";
import { isLocalFileGone, sourceTypeForRadio } from "./sources";
import {
  AUDIO_IN_HANDLE,
  AUDIO_OUT_HANDLE,
  STATION_ROW_HEIGHT,
  stationNodeId,
} from "./templates";
import {
  connectionVerdict,
  parseHandleId,
  prepareConnectionAnalysis,
} from "./validate";
import type {
  Connection,
  ConnectionAnalysis,
  Issue,
  ValidateOptions,
} from "./validate";

type StationNode = Extract<GraphNode, { type: "station" }>;
type Position = GraphNode["position"];
type Viewport = NodeGraph["viewport"];

export type NativeParams = Partial<
  Extract<GraphNode, { type: "filter" }>["data"] &
    Extract<GraphNode, { type: "pan" }>["data"] &
    Extract<GraphNode, { type: "gain" }>["data"] &
    Extract<GraphNode, { type: "crossfade" }>["data"]
>;

function onlyFields<TFields extends object>(
  fields: TFields,
  isWanted: (key: string) => boolean
): Partial<TFields> {
  const wanted: Partial<TFields> = { ...fields };
  for (const key of Object.keys(wanted)) {
    if (!isWanted(key)) {
      Reflect.deleteProperty(wanted, key);
    }
  }
  return wanted;
}

function holds(data: object, patch: object): boolean {
  return Object.entries(patch).every(
    ([key, value]) => Reflect.get(data, key) === value
  );
}

const FIRST_STATION_OFFSET_X = 480;

function isStation(node: GraphNode): node is StationNode {
  return node.type === "station";
}

export function uniqueId(base: string, taken: ReadonlySet<string>): string {
  let id = base;
  for (let suffix = 2; taken.has(id); suffix += 1) {
    id = `${base}-${suffix}`;
  }
  return id;
}

export function freshNodeId(type: GraphNode["type"]): string {
  return `${type}-${generateId()}`;
}

function isSameRadio(snapshot: Radio, radio: Radio): boolean {
  if (snapshot.id !== undefined && radio.id !== undefined) {
    return String(snapshot.id) === String(radio.id);
  }
  return snapshot.streamUrl === radio.streamUrl;
}

function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) =>
    entry && typeof entry === "object" && !Array.isArray(entry)
      ? Object.fromEntries(
          Object.entries(entry).toSorted(([left], [right]) =>
            left.localeCompare(right)
          )
        )
      : entry
  );
}

export function findStationNodes(
  graph: Pick<NodeGraph, "nodes">,
  radio: Radio
): StationNode[] {
  return graph.nodes.filter(
    (node): node is StationNode =>
      isStation(node) &&
      node.data.radio !== null &&
      isSameRadio(node.data.radio, radio)
  );
}

export function findStationNode(
  graph: Pick<NodeGraph, "nodes">,
  radio: Radio
): StationNode | undefined {
  return findStationNodes(graph, radio)[0];
}

export function wireToSpeakers(graph: NodeGraph, source: string): GraphEdge[] {
  const speakers = graph.nodes.find((node) => node.type === "speakers");
  if (!speakers) {
    return graph.edges;
  }
  const edgeIds = new Set(graph.edges.map((edge) => edge.id));
  return [
    ...graph.edges,
    {
      gain: 1,
      id: uniqueId(`${source}->${speakers.id}`, edgeIds),
      muted: false,
      source,
      sourceHandle: AUDIO_OUT_HANDLE,
      target: speakers.id,
      targetHandle: AUDIO_IN_HANDLE,
    },
  ];
}

const EMPTY_SOURCE_ROW_HEIGHT = {
  file: 240,
  platform: 320,
  station: STATION_ROW_HEIGHT,
} as const;
const AUDIO_INPUT_ROW_HEIGHT = 340;
const SOURCE_COLUMN_WIDTH = 240;
const FX_GAP_X = 40;
const FX_COLUMN_WIDTH = 296 + FX_GAP_X;

export function rowHeight(node: GraphNode): number {
  if (node.type === "deviceIn") {
    return AUDIO_INPUT_ROW_HEIGHT;
  }
  if (!isRadioSourceNode(node)) {
    return STATION_ROW_HEIGHT;
  }
  const { radio } = node.data;
  const empty =
    radio === null || (node.type === "file" && isLocalFileGone(radio));
  return empty ? EMPTY_SOURCE_ROW_HEIGHT[node.type] : STATION_ROW_HEIGHT;
}

function bottomOf(nodes: readonly GraphNode[]): number {
  return Math.max(...nodes.map((node) => node.position.y + rowHeight(node)));
}

function speakersOf(graph: NodeGraph): GraphNode | undefined {
  return graph.nodes.find((node) => node.type === "speakers");
}

function firstSourceX(graph: NodeGraph, speakers: GraphNode): number {
  const between = graph.nodes
    .filter(
      (node) => !isStripSource(node) && node.position.x < speakers.position.x
    )
    .map((node) => node.position.x);
  return between.length > 0
    ? Math.min(...between) - FX_GAP_X - SOURCE_COLUMN_WIDTH
    : speakers.position.x - FIRST_STATION_OFFSET_X;
}

export function nextStationPosition(graph: NodeGraph): Position {
  const [first] = graph.nodes.filter(isStripSource);
  if (first) {
    const column = graph.nodes.filter(
      (node) =>
        isStripSource(node) ||
        Math.abs(node.position.x - first.position.x) < SOURCE_COLUMN_WIDTH
    );
    return { x: first.position.x, y: bottomOf(column) };
  }
  const speakers = speakersOf(graph);
  return speakers
    ? { x: firstSourceX(graph, speakers), y: speakers.position.y }
    : { x: 0, y: 0 };
}

function sourceColumnsRight(graph: NodeGraph, speakers: GraphNode): number {
  const lefts = graph.nodes
    .filter(
      (node) => isStripSource(node) && node.position.x < speakers.position.x
    )
    .map((node) => node.position.x);
  const left =
    lefts.length > 0 ? Math.max(...lefts) : firstSourceX(graph, speakers);
  return left + SOURCE_COLUMN_WIDTH;
}

export function nextFxPosition(graph: NodeGraph): Position | null {
  const speakers = speakersOf(graph);
  if (!speakers) {
    return null;
  }
  return {
    x: sourceColumnsRight(graph, speakers) + FX_GAP_X,
    y: bottomOf(graph.nodes),
  };
}

export function withFxColumn(graph: NodeGraph): NodeGraph {
  const speakers = speakersOf(graph);
  const fx = nextFxPosition(graph);
  if (!(speakers && fx)) {
    return graph;
  }
  const edge = speakers.position.x;
  const shift = fx.x + FX_COLUMN_WIDTH - edge;
  if (shift <= 0) {
    return graph;
  }
  return {
    ...graph,
    nodes: graph.nodes.map((node) =>
      node.position.x >= edge && !isStripSource(node)
        ? {
            ...node,
            position: { ...node.position, x: node.position.x + shift },
          }
        : node
    ),
  };
}

export function nextOutputPosition(graph: NodeGraph): Position | null {
  const speakers = speakersOf(graph);
  if (!speakers) {
    return null;
  }
  const column = graph.nodes.filter(
    (node) =>
      Math.abs(node.position.x - speakers.position.x) < SOURCE_COLUMN_WIDTH
  );
  return { x: speakers.position.x, y: bottomOf(column) };
}

function emptySlotOnSpeakers(graph: NodeGraph): GraphNode | undefined {
  const speakers = new Set(
    graph.nodes.filter((node) => node.type === "speakers").map((n) => n.id)
  );
  return graph.nodes.find((node) => {
    if (
      (node.type !== "station" && node.type !== "platform") ||
      node.data.radio !== null
    ) {
      return false;
    }
    const out = graph.edges.filter((edge) => edge.source === node.id);
    return (
      out.length > 0 &&
      out.every(
        (edge) =>
          speakers.has(edge.target) && edge.targetHandle === AUDIO_IN_HANDLE
      )
    );
  });
}

export function setSourceRadio(
  graph: NodeGraph,
  nodeId: string,
  radio: Radio
): NodeGraph {
  let changed = false;
  const nodes = graph.nodes.map((node): GraphNode => {
    if (node.id !== nodeId || !isRadioSourceNode(node)) {
      return node;
    }
    changed = true;
    const { muted, strip, volume } = node.data;
    const metadata = radio.platformMetadata;
    if (metadata?.platform === "device-input") {
      return {
        ...node,
        data: {
          capture: metadata.capture,
          channelSelection: metadata.channelSelection,
          deviceId: metadata.deviceId,
          deviceLabel: metadata.deviceLabel,
          echoCancellation: false,
          muted,
          sourceUrl: metadata.sourceUrl,
          strip: stripForType("deviceIn", strip),
          volume,
        },
        type: "deviceIn",
      };
    }
    const type = sourceTypeForRadio(radio);
    if (type === "station") {
      return {
        ...node,
        data: { muted, radio, strip: stripForType(type, strip), volume },
        type,
      };
    }
    const kept = stripForType(type, strip);
    const sameStream = node.data.radio?.streamUrl === radio.streamUrl;
    return {
      ...node,
      data: {
        muted,
        radio,
        strip: sameStream ? kept : { ...kept, cue: null },
        volume,
      },
      type,
    };
  });
  return changed ? { ...graph, nodes } : graph;
}

export function addStationNode(
  graph: NodeGraph,
  radio: Radio
): { graph: NodeGraph; nodeId: string } {
  const existing = findStationNode(graph, radio);
  if (existing) {
    return { graph, nodeId: existing.id };
  }
  const slot = emptySlotOnSpeakers(graph);
  if (slot) {
    return { graph: setSourceRadio(graph, slot.id, radio), nodeId: slot.id };
  }
  const nodeId = stationNodeId(
    radio,
    new Set(graph.nodes.map((node) => node.id))
  );
  const nodes: GraphNode[] = [
    ...graph.nodes,
    {
      data: { muted: false, radio, strip: stripForType("station"), volume: 1 },
      id: nodeId,
      position: nextStationPosition(graph),
      type: "station",
    },
  ];
  return {
    graph: setSourceRadio(
      { ...graph, edges: wireToSpeakers(graph, nodeId), nodes },
      nodeId,
      radio
    ),
    nodeId,
  };
}

export function setStationRadio(
  graph: NodeGraph,
  nodeId: string,
  radio: Radio
): NodeGraph {
  let changed = false;
  const nodes = graph.nodes.map((node) => {
    if (node.id !== nodeId || !isStation(node)) {
      return node;
    }
    changed = true;
    return { ...node, data: { ...node.data, radio } };
  });
  return changed ? { ...graph, nodes } : graph;
}

export function setTrackSearchPlatform(
  graph: NodeGraph,
  nodeId: string,
  searchPlatform: TrackSearchPlatform | undefined
): NodeGraph {
  let changed = false;
  const nodes = graph.nodes.map((node): GraphNode => {
    if (
      node.id !== nodeId ||
      node.type !== "platform" ||
      node.data.searchPlatform === searchPlatform
    ) {
      return node;
    }
    changed = true;
    return { ...node, data: { ...node.data, searchPlatform } };
  });
  return changed ? { ...graph, nodes } : graph;
}

export function setStationsEnabled(
  graph: NodeGraph,
  nodeIds: Iterable<string>,
  enabled: boolean
): NodeGraph {
  const ids = new Set(nodeIds);
  let changed = false;
  const nodes = graph.nodes.map((node) => {
    if (
      !(ids.has(node.id) && isStation(node) && node.data.radio) ||
      node.data.radio.enabled === enabled
    ) {
      return node;
    }
    changed = true;
    return {
      ...node,
      data: { ...node.data, radio: { ...node.data.radio, enabled } },
    };
  });
  return changed ? { ...graph, nodes } : graph;
}

export function removeNodes(
  graph: NodeGraph,
  nodeIds: Iterable<string>
): NodeGraph {
  const removed = new Set(nodeIds);
  if (!graph.nodes.some((node) => removed.has(node.id))) {
    return graph;
  }
  return {
    ...graph,
    edges: graph.edges.filter(
      (edge) => !(removed.has(edge.source) || removed.has(edge.target))
    ),
    nodes: graph.nodes.filter((node) => !removed.has(node.id)),
  };
}

export function removeEdges(
  graph: NodeGraph,
  edgeIds: Iterable<string>
): NodeGraph {
  const removed = new Set(edgeIds);
  const edges = graph.edges.filter((edge) => !removed.has(edge.id));
  return edges.length === graph.edges.length ? graph : { ...graph, edges };
}

function issueKey(issue: Issue): string {
  return `${issue.code}\u0000${issue.target}\u0000${issue.id}`;
}

export function newIssue(
  before: NodeGraph,
  after: NodeGraph,
  options?: ValidateOptions,
  baseline?: EnginePlan
): Issue | undefined {
  const known = new Set(
    (baseline ?? compiledPlan(before, options)).issues.map(issueKey)
  );
  return compiledPlan(after, options).issues.find(
    (issue) => !known.has(issueKey(issue))
  );
}

function withCleanCable(
  graph: NodeGraph,
  cable: GraphEdge,
  options?: ValidateOptions
): NodeGraph {
  if (!connectionVerdict(graph, cable, options).ok) {
    return graph;
  }
  const next = { ...graph, edges: [...graph.edges, cable] };
  return newIssue(graph, next, options) ? graph : next;
}

function cableIdsOf(graph: NodeGraph): Set<string> {
  return new Set(graph.edges.map((edge) => edge.id));
}

function withoutBranchParams(edge: GraphEdge): GraphEdge {
  const { pan: _pan, solo: _solo, ...kept } = edge;
  return kept;
}

function withoutControlParams(edge: GraphEdge): GraphEdge {
  const { depth: _depth, parameter: _parameter, ...kept } = edge;
  return kept;
}

function healedControlParams(upstream: GraphEdge, downstream: GraphEdge) {
  if (parseHandleId(upstream.targetHandle)?.kind !== "control") {
    return {};
  }
  return {
    depth: controlDepth(upstream) * controlDepth(downstream),
    parameter: downstream.parameter,
  };
}

function healBranch(
  node: GraphNode | undefined,
  downstream: GraphEdge
): HealBranch {
  if (!isSplitNode(node)) {
    return NO_HEAL_BRANCH;
  }
  const handle = downstream.sourceHandle;
  const basePan = branchBasePan(node, handle);
  return {
    gain: branchBaseGain(node, handle),
    muted: branchBaseMuted(node, handle),
    ...(downstream.pan === undefined && basePan === 0
      ? {}
      : { pan: (downstream.pan ?? 0) + basePan }),
    solo: downstream.solo === true || branchBaseSolo(node, handle),
  };
}

function healedBranch(
  upstream: GraphEdge,
  branch: HealBranch,
  source: GraphNode | undefined
): Pick<GraphEdge, "pan" | "solo"> {
  if (!isSplitNode(source)) {
    return {};
  }
  const pan =
    upstream.pan === undefined && branch.pan === undefined
      ? undefined
      : Math.max(-1, Math.min(1, (upstream.pan ?? 0) + (branch.pan ?? 0)));
  return {
    ...(pan === undefined ? {} : { pan }),
    ...(upstream.solo === undefined ? {} : { solo: upstream.solo }),
  };
}

function removeNodeHealed(
  graph: NodeGraph,
  nodeId: string,
  removing: ReadonlySet<string>,
  options?: ValidateOptions
): { graph: NodeGraph; loud: boolean; panned: boolean } {
  const ins = graph.edges.filter(
    (edge) => edge.target === nodeId && edge.source !== nodeId
  );
  const outs = graph.edges.filter(
    (edge) => edge.source === nodeId && edge.target !== nodeId
  );
  const nodeOf = (id: string) => graph.nodes.find((node) => node.id === id);
  const removed = nodeOf(nodeId);
  let next = removeNodes(graph, [nodeId]);
  let loud = false;
  let panned = false;
  for (const upstream of ins) {
    const keepsPan = isSplitNode(nodeOf(upstream.source));
    const kind = parseHandleId(upstream.targetHandle)?.kind;
    const heals = outs.flatMap((downstream) =>
      kind && kind === parseHandleId(downstream.sourceHandle)?.kind
        ? [{ branch: healBranch(removed, downstream), downstream }]
        : []
    );
    const soloed = heals.some(({ branch }) => branch.solo);
    for (const { branch, downstream } of heals) {
      const gain = upstream.gain * downstream.gain * branch.gain;
      if (gain > MAX_EDGE_GAIN) {
        loud ||= !(
          removing.has(upstream.source) || removing.has(downstream.target)
        );
        continue;
      }
      if (!keepsPan && (branch.pan ?? 0) !== 0) {
        panned ||= !(
          removing.has(upstream.source) || removing.has(downstream.target)
        );
        continue;
      }
      const taken = cableIdsOf(next);
      next = withCleanCable(
        next,
        {
          ...withoutControlParams(withoutBranchParams(upstream)),
          ...healedBranch(upstream, branch, nodeOf(upstream.source)),
          gain,
          id: taken.has(upstream.id)
            ? uniqueId(`${upstream.source}->${downstream.target}`, taken)
            : upstream.id,
          muted:
            upstream.muted ||
            downstream.muted ||
            branch.muted ||
            (soloed && !branch.solo),
          target: downstream.target,
          targetHandle: downstream.targetHandle,
          ...healedControlParams(upstream, downstream),
        },
        options
      );
    }
  }
  return { graph: next, loud, panned };
}

function withEveryStationLive(graph: NodeGraph): NodeGraph {
  return {
    ...graph,
    nodes: graph.nodes.map((node) => {
      if (node.type === "deviceIn" && node.data.deviceId === null) {
        return {
          ...node,
          data: { ...node.data, deviceId: PLACEHOLDER_DEVICE_ID },
        };
      }
      if (!isRadioSourceNode(node) || isRadioSourceLive(node)) {
        return node;
      }
      const radio = {
        ...(node.data.radio ?? { name: "", streamUrl: "" }),
        enabled: true,
      };
      return withNodeData(node, {
        radio: isLocalFileGone(radio)
          ? { enabled: true, name: radio.name, streamUrl: "" }
          : radio,
      });
    }),
  };
}

export function removeNodesHealed(
  graph: NodeGraph,
  nodeIds: Iterable<string>,
  options?: ValidateOptions
): GraphEdit {
  const removing = new Set(nodeIds);
  let next = graph;
  for (const nodeId of removing) {
    const healed = removeNodeHealed(next, nodeId, removing, options);
    if (healed.loud) {
      return {
        message: `Those nodes can't be removed without changing a level: the cables around them add up past ${MAX_EDGE_GAIN}×. Turn one down first.`,
        ok: false,
      };
    }
    if (healed.panned) {
      return {
        message:
          "That Split can't be removed without changing the mix: a branch is panned, and a plain cable can't pan. Centre it first.",
        ok: false,
      };
    }
    next = healed.graph;
  }
  if (next !== graph) {
    const remaining = new Set(next.nodes.map((node) => node.id));
    const before = laneRoutes(compile(withEveryStationLive(graph), options));
    const after = laneRoutes(compile(withEveryStationLive(next), options));
    for (const [laneId, sinks] of before) {
      if (
        remaining.has(laneId) &&
        [...sinks].some(
          (sinkId) => remaining.has(sinkId) && !after.get(laneId)?.has(sinkId)
        )
      ) {
        return {
          message:
            "Those nodes can't be removed without disconnecting a source from its output. Remove the cables or the whole branch first.",
          ok: false,
        };
      }
    }
  }
  return { graph: next, ok: true };
}

export function removeSelection(
  graph: NodeGraph,
  selection: { nodes: readonly string[]; edges: readonly string[] },
  options?: ValidateOptions
): GraphEdit {
  const nodes = selection.nodes.filter(
    (id) => graph.nodes.find((node) => node.id === id)?.type !== "speakers"
  );
  return removeNodesHealed(removeEdges(graph, selection.edges), nodes, options);
}

export function connectNodes(
  graph: NodeGraph,
  connection: Connection
): NodeGraph {
  const { source, sourceHandle, target, targetHandle } = connection;
  const parameter = connectionParameter(graph, connection);
  if (!(sourceHandle && targetHandle)) {
    return graph;
  }
  const edgeIds = new Set(graph.edges.map((edge) => edge.id));
  return {
    ...graph,
    edges: [
      ...graph.edges,
      {
        gain: 1,
        id: uniqueId(`${source}->${target}`, edgeIds),
        muted: false,
        ...(parameter === undefined ? {} : { parameter }),
        source,
        sourceHandle,
        target,
        targetHandle,
      },
    ],
  };
}

function normalizeControlCable(graph: NodeGraph, edge: GraphEdge): GraphEdge {
  if (
    parseHandleId(edge.sourceHandle)?.kind !== "control" ||
    parseHandleId(edge.targetHandle)?.kind !== "control"
  ) {
    return withoutControlParams(edge);
  }
  const target = graph.nodes.find((node) => node.id === edge.target);
  if (
    edge.targetHandle === "in:control:parameter" &&
    target &&
    modulationParameters(target).some(
      (parameter) => parameter.key === edge.parameter
    )
  ) {
    return edge;
  }
  const { parameter: _parameter, ...kept } = edge;
  return kept;
}

export function reconnectCandidate(
  graph: NodeGraph,
  old: GraphEdge,
  connection: Connection
): GraphEdge {
  return normalizeControlCable(graph, {
    ...(isSplitNode(graph.nodes.find((node) => node.id === connection.source))
      ? old
      : withoutBranchParams(old)),
    depth:
      parseHandleId(old.targetHandle)?.kind === "control" &&
      (old.targetHandle === "in:control:parameter") !==
        (connection.targetHandle === "in:control:parameter")
        ? controlDepth(old)
        : old.depth,
    source: connection.source,
    sourceHandle: connection.sourceHandle ?? "",
    target: connection.target,
    targetHandle: connection.targetHandle ?? "",
    ...(connection.parameter === undefined
      ? {}
      : { parameter: connection.parameter }),
  });
}

export function reconnectEdge(
  graph: NodeGraph,
  edgeId: string,
  connection: Connection,
  options?: ValidateOptions
): GraphEdit {
  const old = graph.edges.find((edge) => edge.id === edgeId);
  if (!old) {
    return { message: "That cable is gone", ok: false };
  }
  if (
    old.source === connection.source &&
    old.sourceHandle === connection.sourceHandle &&
    old.target === connection.target &&
    old.targetHandle === connection.targetHandle &&
    (connection.parameter === undefined ||
      old.parameter === connection.parameter)
  ) {
    return { graph, ok: true };
  }
  const without = removeEdges(graph, [edgeId]);
  const replacement = reconnectCandidate(graph, old, connection);
  replacement.parameter = connectionParameter(without, replacement);
  const verdict = connectionVerdict(without, replacement, options);
  if (!verdict.ok) {
    return { message: verdict.message, ok: false };
  }
  return {
    graph: {
      ...graph,
      edges: graph.edges.map((edge) => (edge === old ? replacement : edge)),
    },
    ok: true,
  };
}

export function moveNodes(
  graph: NodeGraph,
  positions: ReadonlyMap<string, Position>
): NodeGraph {
  let changed = false;
  const nodes = graph.nodes.map((node) => {
    const position = positions.get(node.id);
    if (
      !position ||
      (position.x === node.position.x && position.y === node.position.y)
    ) {
      return node;
    }
    changed = true;
    return { ...node, position: { x: position.x, y: position.y } };
  });
  return changed ? { ...graph, nodes } : graph;
}

export function setViewport(graph: NodeGraph, viewport: Viewport): NodeGraph {
  const { x, y, zoom } = viewport;
  const current = graph.viewport;
  return current.x === x && current.y === y && current.zoom === zoom
    ? graph
    : { ...graph, viewport: { x, y, zoom } };
}

export function syncStationSnapshots(
  graph: NodeGraph,
  resolve: (radio: Radio) => Radio | undefined
): NodeGraph {
  let changed = false;
  const nodes = graph.nodes.map((node) => {
    if (!isStation(node) || node.data.radio === null) {
      return node;
    }
    const live = resolve(node.data.radio);
    if (!live || stableJson(live) === stableJson(node.data.radio)) {
      return node;
    }
    changed = true;
    return { ...node, data: { ...node.data, radio: live } };
  });
  return changed ? { ...graph, nodes } : graph;
}

export function setEffectParams(
  graph: NodeGraph,
  nodeId: string,
  patch: Partial<EffectConfig>
): NodeGraph {
  let changed = false;
  const nodes = graph.nodes.map((node) => {
    if (
      node.id !== nodeId ||
      !isEffectNode(node) ||
      holds(node.data.effect, patch)
    ) {
      return node;
    }
    changed = true;
    return withEffect(node, patch);
  });
  return changed ? { ...graph, nodes } : graph;
}

export function setNativeParams(
  graph: NodeGraph,
  nodeId: string,
  patch: NativeParams
): NodeGraph {
  let changed = false;
  const nodes = graph.nodes.map((node) => {
    if (node.id !== nodeId || !isNativeNode(node)) {
      return node;
    }
    const own = onlyFields(patch, (key) => key in node.data);
    if (holds(node.data, own)) {
      return node;
    }
    changed = true;
    return withNodeData(node, own);
  });
  return changed ? { ...graph, nodes } : graph;
}

type DeviceInData = Extract<GraphNode, { type: "deviceIn" }>["data"];
type DeviceOutData = Extract<GraphNode, { type: "deviceOut" }>["data"];

export type DeviceParams = Partial<
  Omit<DeviceInData, "muted" | "volume"> & DeviceOutData
>;

export function setDeviceParams(
  graph: NodeGraph,
  nodeId: string,
  patch: DeviceParams
): NodeGraph {
  let changed = false;
  const nodes = graph.nodes.map((node) => {
    if (
      node.id !== nodeId ||
      !(node.type === "deviceIn" || node.type === "deviceOut")
    ) {
      return node;
    }
    const own = onlyFields(patch, (key) => key in node.data);
    if (holds(node.data, own)) {
      return node;
    }
    changed = true;
    return withNodeData(node, own);
  });
  return changed ? { ...graph, nodes } : graph;
}

export type StripParams = Partial<MediaStrip & InputStrip>;

function withStrip<TNode extends StripSourceNode>(
  node: TNode,
  changes: StripParams
): TNode {
  const strip = { ...node.data.strip, ...changes };
  return { ...node, data: { ...node.data, strip } };
}

export function setSourceStrip(
  graph: NodeGraph,
  nodeId: string,
  patch: StripParams
): NodeGraph {
  let changed = false;
  const nodes = graph.nodes.map((node): GraphNode => {
    if (node.id !== nodeId || !isStripSource(node)) {
      return node;
    }
    const { strip } = node.data;
    const own = onlyFields(patch, (key) => key in strip);
    if (holds(strip, own)) {
      return node;
    }
    changed = true;
    return withStrip(node, own);
  });
  return changed ? { ...graph, nodes } : graph;
}

export function withMonitorsOff(graph: NodeGraph): NodeGraph {
  let changed = false;
  const nodes = graph.nodes.map((node): GraphNode => {
    if (node.type !== "deviceIn" || !node.data.strip.monitor) {
      return node;
    }
    changed = true;
    return {
      ...node,
      data: { ...node.data, strip: { ...node.data.strip, monitor: false } },
    };
  });
  return changed ? { ...graph, nodes } : graph;
}

export type GraphEdit =
  | { ok: true; graph: NodeGraph }
  | { ok: false; message: string };

export function isLoose(graph: NodeGraph, nodeId: string): boolean {
  return !graph.edges.some(
    (edge) => edge.source === nodeId || edge.target === nodeId
  );
}

export function insertNodeOnEdge(
  graph: NodeGraph,
  nodeId: string,
  edgeId: string,
  options?: ValidateOptions,
  prepared?: { cut: ConnectionAnalysis; plan: EnginePlan }
): GraphEdit {
  const edge = graph.edges.find((entry) => entry.id === edgeId);
  const node = graph.nodes.find((entry) => entry.id === nodeId);
  if (!(edge && node)) {
    return { message: "That cable or node is gone", ok: false };
  }
  if (!isLoose(graph, nodeId)) {
    return {
      message: "Only a node with no cables goes into a cable",
      ok: false,
    };
  }
  const { ports } = getNodeDefinition(node.type);
  const index = graph.edges.indexOf(edge);
  const others = graph.edges.filter((entry) => entry !== edge);
  const cut = { ...graph, edges: others };
  const cutAnalysis = prepared?.cut ?? prepareConnectionAnalysis(cut, options);
  let refusal: string | null = null;
  for (const input of ports.filter((port) => port.direction === "in")) {
    const upstream = normalizeControlCable(graph, {
      ...withoutControlParams(edge),
      target: nodeId,
      targetHandle: portHandleId(input),
    });
    const up = connectionVerdict(cut, upstream, options, cutAnalysis);
    if (!up.ok) {
      refusal ??= up.message;
      continue;
    }
    const withUpstream = {
      ...cut,
      edges: graph.edges.map((entry) => (entry === edge ? upstream : entry)),
    };
    for (const output of ports.filter((port) => port.direction === "out")) {
      const downstream = normalizeControlCable(graph, {
        depth: edge.depth,
        gain: 1,
        id: uniqueId(`${nodeId}->${edge.target}`, cableIdsOf(graph)),
        muted: false,
        parameter: edge.parameter,
        source: nodeId,
        sourceHandle: portHandleId(output),
        target: edge.target,
        targetHandle: edge.targetHandle,
      });
      const down = connectionVerdict(withUpstream, downstream, options);
      if (!down.ok) {
        refusal ??= down.message;
        continue;
      }
      const edges = [...withUpstream.edges];
      edges.splice(index + 1, 0, downstream);
      const inserted = { ...graph, edges };
      const issue = newIssue(graph, inserted, options, prepared?.plan);
      if (issue) {
        refusal = issue.message;
        continue;
      }
      return { graph: inserted, ok: true };
    }
  }
  return {
    message:
      refusal ??
      `A ${getNodeDefinition(node.type).name} can't go into this cable`,
    ok: false,
  };
}

type HealBranch = {
  gain: number;
  muted: boolean;
  pan?: number;
  solo: boolean;
};

const NO_HEAL_BRANCH: HealBranch = { gain: 1, muted: false, solo: false };

const PLACEHOLDER_DEVICE_ID = "placeholder";

export function isSwappableType(
  type: GraphNode["type"]
): type is EffectNodeType {
  return isEffectNodeType(type) && !isContainerType(type);
}

function newEffectNode(
  type: EffectNodeType,
  place: Pick<GraphNode, "id" | "pinned" | "position">
): EffectNode {
  const data = { effect: createNodeEffectConfig(type, place.id) };
  // oxlint-disable-next-line typescript/consistent-type-assertions -- the effect is made of the type that the node gets
  return { ...place, data, type } as EffectNode;
}

export function swapEffect(
  graph: NodeGraph,
  nodeId: string,
  type: EffectNodeType
): NodeGraph {
  const node = graph.nodes.find((entry) => entry.id === nodeId);
  if (!(isEffectNode(node) && isSwappableType(node.type))) {
    return graph;
  }
  if (!isSwappableType(type) || node.type === type) {
    return graph;
  }
  const { effect } = node.data;
  const kept = new Set([
    "enabled",
    ...WRAPPER_PARAMETERS.map(({ key }) => key),
  ]);
  const carried = onlyFields(
    effect,
    (key) => kept.has(key) && Reflect.get(effect, key) !== undefined
  );
  const handles = new Set(getNodeDefinition(type).ports.map(portHandleId));
  const edges = graph.edges.filter(
    (edge) =>
      !(
        (edge.target === nodeId && !handles.has(edge.targetHandle)) ||
        (edge.source === nodeId && !handles.has(edge.sourceHandle))
      )
  );
  const { data: _, type: __, ...place } = node;
  const swapped = withEffect(newEffectNode(type, place), carried);
  const nodes = graph.nodes.map((entry) =>
    entry.id === nodeId ? swapped : entry
  );
  return {
    ...graph,
    edges: edges.length === graph.edges.length ? graph.edges : edges,
    nodes,
  };
}

export function toggleBypass(
  graph: NodeGraph,
  nodeIds: Iterable<string>
): NodeGraph {
  const ids = new Set(nodeIds);
  const effects = graph.nodes.flatMap((node) =>
    ids.has(node.id) && isEffectNode(node) ? [node.data.effect] : []
  );
  const enabled = effects.every((effect) => !effect.enabled);
  let next = graph;
  for (const effect of effects) {
    next = setEffectParams(next, effect.id, { enabled });
  }
  return next;
}

export const DUPLICATE_OFFSET_PX = 40;

function effectCopy(effect: EffectConfig, from: string, to: string) {
  const scoped = (id: string) =>
    id.startsWith(`${from}:`) ? `${to}${id.slice(from.length)}` : id;
  const visit = (current: EffectConfig, id: string): EffectConfig =>
    isEffectContainer(current)
      ? {
          ...current,
          chains: current.chains.map((chain) => ({
            ...chain,
            effects: chain.effects.map((child) =>
              visit(child, scoped(child.id))
            ),
            id: scoped(chain.id),
          })),
          id,
        }
      : { ...current, id };
  return visit(effect, to);
}

function fedCopies(
  originals: readonly GraphNode[],
  inside: readonly GraphEdge[]
): Set<string> {
  const fed = new Set(
    originals.flatMap((node) =>
      getNodeDefinition(node.type).ports.some(
        (port) => port.direction === "in" && port.kind === "audio"
      )
        ? []
        : [node.id]
    )
  );
  const audio = inside.filter(
    (edge) => parseHandleId(edge.targetHandle)?.kind === "audio"
  );
  let grew = true;
  while (grew) {
    grew = false;
    for (const edge of audio) {
      if (fed.has(edge.source) && !fed.has(edge.target)) {
        fed.add(edge.target);
        grew = true;
      }
    }
  }
  return fed;
}

export function duplicateNodes(
  graph: NodeGraph,
  nodeIds: Iterable<string>,
  options?: ValidateOptions
): { graph: NodeGraph; nodeIds: string[]; message?: string } {
  const ids = new Set(nodeIds);
  const originals = graph.nodes.filter(
    (node) => ids.has(node.id) && node.type !== "speakers"
  );
  if (originals.length === 0) {
    return { graph, nodeIds: [] };
  }
  const taken = new Set(graph.nodes.map((node) => node.id));
  const copyOf = new Map<string, string>();
  const copies = originals.map((node): GraphNode => {
    let id: string;
    if (isRadioSourceNode(node) && node.data.radio) {
      id = stationNodeId(node.data.radio, taken);
    } else if (node.type === "station") {
      id = uniqueId("src-slot", taken);
    } else {
      id = freshNodeId(node.type);
    }
    taken.add(id);
    copyOf.set(node.id, id);
    const position = {
      x: node.position.x + DUPLICATE_OFFSET_PX,
      y: node.position.y + DUPLICATE_OFFSET_PX,
    };
    return isEffectNode(node)
      ? withEffect(
          { ...node, id, position },
          effectCopy(node.data.effect, node.id, id)
        )
      : { ...node, id, position };
  });
  const cableIds = cableIdsOf(graph);
  const copyCable = (edge: GraphEdge): GraphEdge => {
    const source = copyOf.get(edge.source) ?? edge.source;
    const target = copyOf.get(edge.target) ?? edge.target;
    const id = uniqueId(`${source}->${target}`, cableIds);
    cableIds.add(id);
    return { ...edge, id, source, target };
  };
  const inside = graph.edges.filter(
    (edge) => copyOf.has(edge.source) && copyOf.has(edge.target)
  );
  const fed = fedCopies(originals, inside);
  const leaving = graph.edges.filter(
    (edge) => fed.has(edge.source) && !copyOf.has(edge.target)
  );
  let next: NodeGraph = {
    ...graph,
    edges: [...graph.edges, ...inside.map(copyCable)],
    nodes: [...graph.nodes, ...copies],
  };
  const issue = newIssue(graph, next, options);
  if (issue) {
    return { graph, message: issue.message, nodeIds: [] };
  }
  for (const edge of leaving) {
    next = withCleanCable(next, copyCable(edge), options);
  }
  return { graph: next, nodeIds: [...copyOf.values()] };
}
