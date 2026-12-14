/**
 * Graph Edits
 *
 * Pure edits the canvas commits to the node store: cables in and out, nodes
 * moved or removed, FX and native strip params, the viewport, and the
 * Source edits behind search. Filling a Station, Track or File with a radio
 * of another kind turns the node into the one that plays it. The search bar adds
 * a Station wired to Speakers, an empty Station slot is filled in place, and
 * saved-station snapshots follow their records (a rename, a new stream, a
 * hide). Each returns the same graph when nothing changes, so a no-op
 * commits nothing.
 *
 * Cable surgery, Pure Data style: a node dropped on a cable goes into it, a
 * deleted node heals the path it sat on, an FX swaps its type in place, and
 * a selection bypasses or duplicates. A copied cable that would not compile
 * is left out; an insert that would not compile, or a deletion that would
 * disconnect an existing audio path, is refused with the reason.
 */

import { SecureRandom } from "effect/crypto";

import type { EffectConfig } from "@/lib/audio/dsp/effects/types";
import { UNIVERSAL_EFFECT_PARAM_KEYS } from "@/lib/audio/dsp/effects/universal-params";
import {
  isEffectContainer,
  isEffectContainerType,
} from "@/lib/audio/dsp/routing/effect-tree";
import type { Radio } from "@/lib/audio/playback/types";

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
  isRadioSourceNode,
  isStripSource,
  MAX_EDGE_GAIN,
  stripForType,
} from "./schema";
import type {
  EffectNodeType,
  GraphEdge,
  GraphNode,
  InputStrip,
  MediaStrip,
  NodeGraph,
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
type NativeNode = Extract<GraphNode, { type: "filter" | "pan" | "gain" }>;
type Position = GraphNode["position"];
type Viewport = NodeGraph["viewport"];

/** The data a Filter, Pan or Gain node holds, any of its fields. */
export type NativeParams = Partial<
  Extract<GraphNode, { type: "filter" }>["data"] &
    Extract<GraphNode, { type: "pan" }>["data"] &
    Extract<GraphNode, { type: "gain" }>["data"]
>;

function isNative(node: GraphNode): node is NativeNode {
  return node.type === "filter" || node.type === "pan" || node.type === "gain";
}

/** Shallow: true when every key in `patch` already has that value. */
function holds(data: object, patch: object): boolean {
  return Object.entries(patch).every(
    ([key, value]) => (data as Record<string, unknown>)[key] === value
  );
}

/** Where the first Station goes relative to Speakers: one column left. */
const FIRST_STATION_OFFSET_X = 480;

function isStation(node: GraphNode): node is StationNode {
  return node.type === "station";
}

/** `base`, suffixed until no id in `taken` has it. */
export function uniqueId(base: string, taken: ReadonlySet<string>): string {
  let id = base;
  for (let suffix = 2; taken.has(id); suffix += 1) {
    id = `${base}-${suffix}`;
  }
  return id;
}

/**
 * A new node's id that no other node ever had: a deleted node keeps its
 * MIDI mappings for Undo, keyed by its id, so a new one must not take it.
 */
export function freshNodeId(type: GraphNode["type"]): string {
  return `${type}-${SecureRandom.uuidV4Unsafe()}`;
}

/** Same saved or session id; without ids on both sides, the same stream. */
function isSameRadio(snapshot: Radio, radio: Radio): boolean {
  if (snapshot.id !== undefined && radio.id !== undefined) {
    return String(snapshot.id) === String(radio.id);
  }
  return snapshot.streamUrl === radio.streamUrl;
}

/** JSON with sorted keys, so two records compare by content, not key order. */
function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) =>
    entry && typeof entry === "object" && !Array.isArray(entry)
      ? Object.fromEntries(
          Object.entries(entry).sort(([left], [right]) =>
            left.localeCompare(right)
          )
        )
      : entry
  );
}

/** The Station nodes holding `radio`; a Doppelgänger patch can have two. */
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

/** The first Station node holding `radio`, if the patch has one. */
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

/**
 * The rows an empty Track and File take: their bodies are a platform
 * search and a file form, taller than a Station card.
 */
const EMPTY_SOURCE_ROW_HEIGHT = {
  file: 240,
  platform: 320,
  station: STATION_ROW_HEIGHT,
} as const;
/**
 * An Audio input grows to about 310 px once wired and live (the unplugged
 * and headphones notes, Echo cancellation, Mute and its strip), so its row
 * leaves room for that: a node added below it while it is new is not
 * covered once it is cabled.
 */
const AUDIO_INPUT_ROW_HEIGHT = 340;
/** A Station card's width, for what shares the source column. */
const SOURCE_COLUMN_WIDTH = 240;
/**
 * A new FX's gap from the source column, and from its column to Speakers:
 * a short cable, so a three-column patch stays as narrow as it can on a
 * phone, where the fit stops at a readable zoom.
 */
const FX_GAP_X = 40;
/**
 * The widest FX body plus that gap: four 64 px knob columns (a Cheap
 * Reverb), as the canvas's `moduleWidth` draws at most.
 */
const FX_COLUMN_WIDTH = 296 + FX_GAP_X;

/**
 * The height a node's row takes. A File whose picked file is gone after a
 * reload shows the file form again, so it counts as empty.
 */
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

/**
 * Below the lowest Station, Track, File or Audio input (or anything else
 * placed in their column), or one column left of Speakers in a new patch.
 */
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

function speakersOf(graph: NodeGraph): GraphNode | undefined {
  return graph.nodes.find((node) => node.type === "speakers");
}

/**
 * Where a first source goes in a patch with none: one column left of
 * Speakers, or left of an FX column already standing there (Speakers moved
 * right for it), so the source and the FX column keep clear of each other.
 */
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

/**
 * The source columns' right edge: past the rightmost source left of
 * Speakers (a big patch lays its Stations out in two columns), else where
 * a first source would end.
 */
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

/**
 * A column of its own between the sources and Speakers, below everything,
 * so the cables of an FX wired Input → FX → Speakers run forward and none
 * runs behind a source, in either source column. `null` without Speakers.
 */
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

/**
 * Makes room for the FX column: when Speakers sits too close to the
 * sources for an FX between them, Speakers and everything level with it or
 * right of it move right. The same graph when the column already fits.
 */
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

/**
 * In the Speakers column, below the lowest node there, so a cable into a
 * new output runs beside Speakers' rather than through it. `null` without
 * Speakers.
 */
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

/**
 * The first empty Station slot whose only cables run straight into
 * Speakers, as a new Station from the search would be wired. A slot that
 * also feeds an effect or a key input keeps its role.
 */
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

/**
 * Adds a Station for `radio` wired to Speakers, as the search bar does.
 * A Station already holding `radio` is returned instead of a second one,
 * and an empty slot already wired to Speakers (the Starter's) is filled
 * rather than left beside a new Station.
 */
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

/** Puts `radio` into a Station, e.g. an empty slot picked from its search. */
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

/**
 * Puts `radio` into a Station, Track or File. A radio of another kind turns
 * the node into the one that plays it, in place: its id, cables, fader,
 * mute and what its strip shares stay, so a radio link pasted into a Track
 * becomes a Station.
 */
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
    const kept = stripForType(type, strip);
    // A cue point belongs to the track it was set on.
    const sameStream = node.data.radio?.streamUrl === radio.streamUrl;
    return {
      ...node,
      data: {
        muted,
        radio,
        strip: "cue" in kept && !sameStream ? { ...kept, cue: null } : kept,
        volume,
      },
      type,
    } as GraphNode;
  });
  return changed ? { ...graph, nodes } : graph;
}

/** Locks an empty Track's search to a platform chip, or unlocks it. */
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

/**
 * Shows or hides the radio in these Stations, as its saved record does.
 * Only `enabled` changes, so it applies to older snapshots of the patch too.
 */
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

/** Removes nodes and every cable touching them. */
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

/**
 * What the delete key removes: the selected cables, then the selected nodes
 * with every cable touching them, each healing the path it sat on. A cable
 * deleted on purpose is gone first, so no heal runs through it. Speakers
 * stays, as it can't be deleted. A refused node deletion also keeps the
 * selected cables, so the whole edit is atomic.
 */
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

/** Adds a cable at unity gain. Validation happens before, on drag. */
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

/**
 * Rewires cable `edgeId` to `connection`, as dragging a cable end does: the
 * old cable goes and the new one comes in one edit, checked against the
 * patch without the old one, so an input it filled takes the new cable.
 * Its id, order and settings stay. Branch settings follow a split output;
 * a parameter follows a compatible target, and depth follows control cables.
 */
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

/** The same cable metadata for drag verdicts and the final reconnect edit. */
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

/** Where the canvas was panned and zoomed to, restored when it remounts. */
export function setViewport(graph: NodeGraph, viewport: Viewport): NodeGraph {
  const { x, y, zoom } = viewport;
  const current = graph.viewport;
  return current.x === x && current.y === y && current.zoom === zoom
    ? graph
    : { ...graph, viewport: { x, y, zoom } };
}

/**
 * Refreshes each Station's radio snapshot from its live record: an edit, a
 * hide or show, or a session station saved under a new id. `resolve` finds
 * the live record; a Station whose record is gone keeps its snapshot, so the
 * patch still opens.
 */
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

/**
 * Merges `patch` into an FX node's effect, e.g. a knob turn or its enable
 * switch. The effect id stays the node id, so openDAW updates in place.
 */
export function setEffectParams(
  graph: NodeGraph,
  nodeId: string,
  patch: Partial<EffectConfig>
): NodeGraph {
  let changed = false;
  const nodes = graph.nodes.map((node) => {
    if (node.id !== nodeId || !isEffectNodeType(node.type)) {
      return node;
    }
    const { effect } = node.data as { effect: EffectConfig };
    if (holds(effect, patch)) {
      return node;
    }
    changed = true;
    return {
      ...node,
      data: {
        effect: { ...effect, ...patch, id: nodeId, type: effect.type },
      },
    } as GraphNode;
  });
  return changed ? { ...graph, nodes } : graph;
}

/**
 * Merges `patch` into a Filter, Pan or Gain node's data. Fields the node
 * doesn't have (a cutoff sent to a Pan) are ignored.
 */
export function setNativeParams(
  graph: NodeGraph,
  nodeId: string,
  patch: NativeParams
): NodeGraph {
  let changed = false;
  const nodes = graph.nodes.map((node) => {
    if (node.id !== nodeId || !isNative(node)) {
      return node;
    }
    const own = Object.fromEntries(
      Object.entries(patch).filter(([key]) => key in node.data)
    );
    if (holds(node.data, own)) {
      return node;
    }
    changed = true;
    return { ...node, data: { ...node.data, ...own } } as GraphNode;
  });
  return changed ? { ...graph, nodes } : graph;
}

type DeviceInData = Extract<GraphNode, { type: "deviceIn" }>["data"];
type DeviceOutData = Extract<GraphNode, { type: "deviceOut" }>["data"];

/** What an Audio input or Output device body can change. */
export type DeviceParams = Partial<
  Omit<DeviceInData, "muted" | "volume"> & DeviceOutData
>;

/**
 * Merges `patch` into an Audio input's or Output device's data, e.g. the
 * device picked or its channels. Fields the node doesn't have are ignored.
 */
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
    const own = Object.fromEntries(
      Object.entries(patch).filter(([key]) => key in node.data)
    );
    if (holds(node.data, own)) {
      return node;
    }
    changed = true;
    return { ...node, data: { ...node.data, ...own } } as GraphNode;
  });
  return changed ? { ...graph, nodes } : graph;
}

/** What a source's channel strip can change; the rest of its kind ignores. */
export type StripParams = Partial<MediaStrip & InputStrip>;

/**
 * Merges `patch` into a source's channel strip. Fields its kind has no
 * control for (a Station's speed, say) are ignored, so a shared control
 * can never give a Station a transport.
 */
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
    const own = Object.fromEntries(
      Object.entries(patch).filter(([key]) => key in strip)
    );
    if (holds(strip, own)) {
      return node;
    }
    changed = true;
    return {
      ...node,
      data: { ...node.data, strip: { ...strip, ...own } },
    } as GraphNode;
  });
  return changed ? { ...graph, nodes } : graph;
}

/**
 * Every Audio input with Monitor off, as a patch loads: Go live is never
 * restored, since a mic opens only from a gesture.
 */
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

/** An edit that can be refused, with the reason a toast shows. */
export type GraphEdit =
  | { ok: true; graph: NodeGraph }
  | { ok: false; message: string };

function issueKey(issue: Issue): string {
  return `${issue.code}\u0000${issue.target}\u0000${issue.id}`;
}

/**
 * The first problem `after` has that `before` hadn't, as the compiler sees
 * it: the validator's rules plus its own (a Filter only right after the
 * station, branches joined in a Merge). The backend estimate plays no
 * part, so any environment will do.
 */
export function newIssue(
  before: NodeGraph,
  after: NodeGraph,
  options?: ValidateOptions,
  baseline?: EnginePlan
): Issue | undefined {
  const env = { crossOriginIsolated: false, ...options };
  const known = new Set(
    (baseline ?? compiledPlan(before, env)).issues.map(issueKey)
  );
  return compiledPlan(after, env).issues.find(
    (issue) => !known.has(issueKey(issue))
  );
}

/** Adds `cable` if it passes validation and the patch still compiles clean. */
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

/** True when no cable touches the node, so it can go into a cable. */
export function isLoose(graph: NodeGraph, nodeId: string): boolean {
  return !graph.edges.some(
    (edge) => edge.source === nodeId || edge.target === nodeId
  );
}

/**
 * Puts a loose node into a cable, A → B becoming A → node → B: dropped on
 * it, or `I` with the cable selected. The cable into the node keeps the old
 * one's id, gain, mute and branch settings, so a branch stays a branch and
 * its level holds; the one out starts at unity. The node's first input and
 * output that fit are used, e.g. a Compressor's main input, not its key.
 * A control cable's parameter and depth stay at the original destination.
 */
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
      // The compiler's reason beats a port's: it is why the fitting pair
      // failed, e.g. a Filter that must sit right after the station.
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

/** A cable without branch pan and solo, which only a split's cables show. */
function withoutBranchParams(edge: GraphEdge): GraphEdge {
  const { pan: _pan, solo: _solo, ...kept } = edge;
  return kept;
}

function withoutControlParams(edge: GraphEdge): GraphEdge {
  const { depth: _depth, parameter: _parameter, ...kept } = edge;
  return kept;
}

/** Keeps modulation settings only on the control destination they describe. */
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

/** Signed gains compose when a control processor is removed from the path. */
function healedControlParams(upstream: GraphEdge, downstream: GraphEdge) {
  if (parseHandleId(upstream.targetHandle)?.kind !== "control") {
    return {};
  }
  return {
    depth: controlDepth(upstream) * controlDepth(downstream),
    parameter: downstream.parameter,
  };
}

/** What a removed node adds to a path out through `downstream`. */
type HealBranch = {
  gain: number;
  muted: boolean;
  pan?: number;
  solo: boolean;
};

const NO_HEAL_BRANCH: HealBranch = { gain: 1, muted: false, solo: false };

/**
 * A split's branch: the cable's pan and solo, with the chain config under
 * them (a Split's -3 dB by default, or a MIDI-learned gain, mute, pan or
 * solo) that the compiler applies too. Any other node adds nothing, and
 * pan or solo on its cables is not drawn, so it doesn't count.
 */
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

/**
 * A healed cable's branch pan: the cable in's (an outer split's branch)
 * plus the deleted split's. Only a cable out of a split shows pan and
 * solo, so one out of anything else gets neither (a panned branch is
 * refused before it gets here); the cable in keeps its own solo, and a
 * deleted split's solo becomes mutes instead.
 */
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

/**
 * Removes one node and heals the path through it: each cable in joins each
 * cable out when the node's two ports are the same kind, so A → X → B
 * becomes A → B, but a key into X never turns into audio. The healed cable
 * keeps the incoming one's id, its gain is both cables' gains, it is muted
 * if either was, and a deleted split's branch folds in too, so the mix
 * keeps its level: its chain gain and mute, its pan when the cable in
 * comes out of a split that can show it, and its solo as a mute on each
 * branch it silenced. A heal that would not validate or compile is left
 * out; so is one louder than a cable can be, which `loud` reports, and a
 * panned branch whose cable in can't pan, which `panned` reports, unless
 * an end of it goes too.
 */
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

/** A device id for an empty Audio input, so its routes compile. */
const PLACEHOLDER_DEVICE_ID = "placeholder";

/**
 * The patch with every source playing: an empty, hidden or re-pick
 * Station, Track or File, or an Audio input with no device, has no lane,
 * so its routes are compiled as though it did.
 */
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
      // A local file not picked in this page stays dormant whatever its
      // record says; a blank stream stands in for it.
      return {
        ...node,
        data: {
          ...node.data,
          radio: isLocalFileGone(radio)
            ? { enabled: true, name: radio.name, streamUrl: "" }
            : radio,
        },
      } as GraphNode;
    }),
  };
}

/**
 * Removes nodes together, each healing the path through it. Refuses the
 * whole edit if an existing source-to-output route is lost while both ends
 * remain, an empty or hidden Station's or a device-less Audio input's
 * included, so it still plays once filled, shown or set, or if a heal
 * would need a cable louder than one can be, which would change the level,
 * or would drop a Split branch's pan onto a cable that can't pan. Explicit
 * cable deletions and removal of a source or output are still allowed; a
 * failed heal must not silently disconnect another lane.
 */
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
    const env = { crossOriginIsolated: false, ...options };
    const remaining = new Set(next.nodes.map((node) => node.id));
    const before = laneRoutes(compile(withEveryStationLive(graph), env));
    const after = laneRoutes(compile(withEveryStationLive(next), env));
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

/** An FX a node can swap to or from: any effect but a split. */
export function isSwappableType(
  type: GraphNode["type"]
): type is EffectNodeType {
  return isEffectNodeType(type) && !isEffectContainerType(type);
}

/**
 * Swaps an FX node to another effect in place. The node keeps its id and
 * position, so MIDI mappings on a param the new effect also has (the
 * universal Mix, In and Out) keep driving it, and every cable stays with
 * its id and handles; only one into a port the new effect lacks (a key
 * into a Delay) goes. The universal wrapper params and the on switch carry
 * over; the rest start at the new effect's defaults.
 */
export function swapEffect(
  graph: NodeGraph,
  nodeId: string,
  type: EffectNodeType
): NodeGraph {
  const node = graph.nodes.find((entry) => entry.id === nodeId);
  if (!(node && isSwappableType(node.type) && isSwappableType(type))) {
    return graph;
  }
  if (node.type === type) {
    return graph;
  }
  const previous = (node.data as { effect: EffectConfig }).effect as Record<
    string,
    unknown
  >;
  const carried = Object.fromEntries(
    [...UNIVERSAL_EFFECT_PARAM_KEYS].flatMap((key) =>
      previous[key] === undefined ? [] : [[key, previous[key]]]
    )
  );
  const handles = new Set(getNodeDefinition(type).ports.map(portHandleId));
  const edges = graph.edges.filter(
    (edge) =>
      !(
        (edge.target === nodeId && !handles.has(edge.targetHandle)) ||
        (edge.source === nodeId && !handles.has(edge.sourceHandle))
      )
  );
  const keyed = edges.some(
    (edge) =>
      edge.target === nodeId &&
      parseHandleId(edge.targetHandle)?.kind === "sidechain"
  );
  const effect = {
    ...createNodeEffectConfig(type, nodeId),
    ...carried,
    // A kept key into a Vocoder is its modulator, as when it was cabled.
    ...(type === "vocoder" && keyed ? { modulatorSource: "external" } : {}),
    id: nodeId,
    type,
  } as EffectConfig;
  const nodes = graph.nodes.map((entry) =>
    entry.id === nodeId
      ? ({ ...entry, data: { effect }, type } as GraphNode)
      : entry
  );
  return {
    ...graph,
    edges: edges.length === graph.edges.length ? graph.edges : edges,
    nodes,
  };
}

/**
 * `B`: bypasses the FX among `nodeIds`, or turns them back on when every
 * one is already off. Only their on switch changes, so playback applies it
 * in place without a duck.
 */
export function toggleBypass(
  graph: NodeGraph,
  nodeIds: Iterable<string>
): NodeGraph {
  const ids = new Set(nodeIds);
  const effects = graph.nodes.flatMap((node) =>
    ids.has(node.id) && isEffectNodeType(node.type)
      ? [(node.data as { effect: EffectConfig }).effect]
      : []
  );
  const enabled = effects.every((effect) => !effect.enabled);
  return effects.reduce(
    (next, effect) => setEffectParams(next, effect.id, { enabled }),
    graph
  );
}

/** How far a copy lands from its original, down and right. */
export const DUPLICATE_OFFSET_PX = 40;

/**
 * An FX config under a copy's id. A split's chains (and anything nested in
 * them) are scoped by its id, as `createDefaultEffectConfig` makes them, so
 * a copy in the same lane as its original never shares a chain id with it.
 */
function effectCopy(effect: EffectConfig, from: string, to: string) {
  const scoped = (id: string) =>
    id.startsWith(`${from}:`) ? `${to}${id.slice(from.length)}` : id;
  const visit = (current: EffectConfig, id: string): EffectConfig =>
    isEffectContainer(current)
      ? ({
          ...current,
          chains: current.chains.map((chain) => ({
            ...chain,
            effects: chain.effects.map((child) =>
              visit(child, scoped(child.id))
            ),
            id: scoped(chain.id),
          })),
          id,
        } as EffectConfig)
      : ({ ...current, id } as EffectConfig);
  return visit(effect, to);
}

/**
 * The copies with sound to send on: each makes its own (no audio input,
 * like a Station), or a copied cable into its audio input comes from one
 * that has. A key alone feeds nothing.
 */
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

/**
 * `Cmd+D`: copies nodes with new ids, offset down and right. An FX or
 * other module copy gets an id no node ever had, so MIDI learned on a
 * deleted copy stays dormant. Cables between
 * the copied nodes come along, and so does each cable out of a copy that
 * has sound to send, where it still fits: a copied Station comes wired to
 * Speakers like its original (a Doppelgänger), but a copy can't take an
 * FX's only input. A lone FX copy comes loose, so it can be dropped into a
 * cable. Speakers is one per patch and stays. Returns the copies' ids, or
 * the same graph with the reason when the copies or the cables between
 * them would not compile.
 */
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
      id = stationNodeId(node.data.radio as Radio, taken);
    } else if (node.type === "station") {
      id = uniqueId("src-slot", taken);
    } else {
      // Like a palette node: a deleted copy's MIDI mappings stay for Undo.
      id = freshNodeId(node.type);
    }
    taken.add(id);
    copyOf.set(node.id, id);
    const position = {
      x: node.position.x + DUPLICATE_OFFSET_PX,
      y: node.position.y + DUPLICATE_OFFSET_PX,
    };
    return isEffectNodeType(node.type)
      ? ({
          ...node,
          data: {
            effect: effectCopy(
              (node.data as { effect: EffectConfig }).effect,
              node.id,
              id
            ),
          },
          id,
          position,
        } as GraphNode)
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
