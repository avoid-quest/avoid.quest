import { isContainerType } from "@avoid.quest/media/opendaw";
import { useDebouncedCallback } from "@tanstack/react-pacer";
import { useSelector } from "@tanstack/react-store";
import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";

import "@/styles/node-mode.css";
import { toast } from "sonner";

import { useByFinger } from "@/lib/hooks/use-by-finger";
import { isEffectNodeType } from "@/lib/node-graph/catalogue";
import { idleKeys, mergeRoles } from "@/lib/node-graph/compile";
import { compiledPlan } from "@/lib/node-graph/compiled-plan";
import {
  connectNodes,
  insertNodeOnEdge,
  isLoose,
  moveNodes,
  reconnectCandidate,
  reconnectEdge,
  removeEdges,
  removeNodesHealed,
  setViewport as setGraphViewport,
} from "@/lib/node-graph/graph-edits";
import { unappliedModulation } from "@/lib/node-graph/modulation-runtime";
import { MODULATION_NODE_TYPES } from "@/lib/node-graph/modulation-schema";
import {
  commitNodeGraph,
  nodeStore,
  setNodeSelection,
  useNodeGraph,
  useNodeSelection,
} from "@/lib/node-graph/node-store";
import type { NodeSelection } from "@/lib/node-graph/node-store";
import { dropOnNode, paletteEntries } from "@/lib/node-graph/palette";
import type { PaletteFrom } from "@/lib/node-graph/palette";
import type { NodeGraph } from "@/lib/node-graph/schema";
import {
  parallelToSeries,
  seriesToParallel,
} from "@/lib/node-graph/series-parallel";
import type { Connection } from "@/lib/node-graph/validate";
import { nodeBypasses } from "@/lib/node-playback";
import { playbackRuntimeStore } from "@/lib/stores/playback-runtime-store";

import { AudioInputNode } from "./audio-input-node";
import { BranchEdge } from "./branch-edge";
import { useCableSurgeryShortcuts } from "./cable-surgery";
import {
  canConnect,
  clearConnectionHints,
  startConnectionHints,
} from "./connection-hints";
import { ControlEdge } from "./control-edge";
import { ControlNode } from "./control-node";
import { EffectNode } from "./effect-node";
import { FileNode } from "./file-node";
import {
  ConnectionMode,
  getViewportForBounds,
  ReactFlow,
  ReactFlowProvider,
  useNodesInitialized,
  useReactFlow,
} from "./flow-adapter";
import type {
  FlowConnection,
  FlowConnectionEnd,
  FlowConnectStart,
  FlowEdge,
  FlowEdgeChangeset,
  FlowEdgeTypes,
  FlowNodeChange,
  FlowNodeChangeset,
  FlowNodeTypes,
  FlowRect,
  FlowViewport,
} from "./flow-adapter";
import {
  cableAt,
  DRAWN_NODE_TYPES,
  dropTargetOf,
  facingPort,
  NODE_ARIA_LABELS,
  pointerOf,
  toFlowEdges,
  toFlowNodes,
} from "./flow-elements";
import { KeyEdge } from "./key-edge";
import { MergeNode } from "./merge-node";
import { NativeStripNode } from "./native-strip-nodes";
import { isCanvasKey, isShortcutIgnored } from "./node-palette";
import type { PaletteRequest } from "./node-palette";
import { FlowPortsRoot } from "./node-port";
import { OutputDeviceNode } from "./output-device-node";
import { SpeakersNode } from "./speakers-node";
import { SplitNode } from "./split-nodes";
import { StationNode } from "./station-node";
import { TrackNode } from "./track-node";

type Point = { x: number; y: number };
type Size = { width: number; height: number };

const nodeTypes = {
  ...Object.fromEntries(
    MODULATION_NODE_TYPES.map((type) => [type, ControlNode])
  ),
  ...Object.fromEntries(
    DRAWN_NODE_TYPES.filter(isEffectNodeType).map((type) => [
      type,
      isContainerType(type) ? SplitNode : EffectNode,
    ])
  ),
  crossfade: NativeStripNode,
  deviceIn: AudioInputNode,
  deviceOut: OutputDeviceNode,
  file: FileNode,
  filter: NativeStripNode,
  gain: NativeStripNode,
  merge: MergeNode,
  pan: NativeStripNode,
  platform: TrackNode,
  speakers: SpeakersNode,
  station: StationNode,
} satisfies FlowNodeTypes;

const edgeTypes = {
  branch: BranchEdge,
  control: ControlEdge,
  key: KeyEdge,
} satisfies FlowEdgeTypes;

const SERIES_PARALLEL_EDITS = {
  p: seriesToParallel,
  s: parallelToSeries,
} as const;

const DRAG_THRESHOLD = 5;

const FIT_VIEW_OPTIONS = { maxZoom: 1, padding: "8.3%" } as const;
const PHONE_FIT_VIEW_OPTIONS = {
  maxZoom: 1,
  minZoom: 0.48,
  padding: "16px",
} as const;
const PHONE_PART = { margin: 16, zoom: 0.6 };
const HINT_CLEARANCE = 32;
const NEAR_ZOOM = 0.9;

export function phoneFitViewport(
  box: FlowRect,
  width: number,
  height: number
): FlowViewport {
  const { maxZoom, minZoom, padding } = PHONE_FIT_VIEW_OPTIONS;
  const whole = getViewportForBounds(box, width, height, 0, maxZoom, padding);
  if (whole.zoom >= minZoom) {
    return whole;
  }
  const { margin, zoom } = PHONE_PART;
  const from = (start: number, size: number, room: number) =>
    Math.max(margin, (room - size * zoom) / 2) - start * zoom;
  return {
    x: from(box.x, box.width, width),
    y: from(box.y, box.height, height),
    zoom,
  };
}

type FitTools = Pick<
  ReturnType<typeof useReactFlow>,
  | "fitView"
  | "getIntersectingNodes"
  | "getNodes"
  | "getNodesBounds"
  | "setViewport"
>;

const shownArea = (
  { width, height }: Size,
  { x, y, zoom }: FlowViewport
): FlowRect => ({
  height: height / zoom,
  width: width / zoom,
  x: -x / zoom,
  y: -y / zoom,
});

function anyNodeInView(
  { getIntersectingNodes }: FitTools,
  wrapper: HTMLElement | null,
  viewport: FlowViewport
): boolean {
  const frame = wrapper?.getBoundingClientRect();
  return (
    !(frame?.width && frame.height) ||
    getIntersectingNodes(shownArea(frame, viewport)).length > 0
  );
}

function fitPatch(
  { fitView, getNodes, getNodesBounds, setViewport }: FitTools,
  wrapper: HTMLElement | null,
  isPhone: boolean,
  duration?: number
): void {
  const frame = wrapper?.getBoundingClientRect();
  const nodes = getNodes();
  if (!(isPhone && frame && nodes.length > 0)) {
    void fitView({ ...FIT_VIEW_OPTIONS, duration });
    return;
  }
  void setViewport(
    phoneFitViewport(getNodesBounds(nodes), frame.width, frame.height),
    { duration }
  );
}

export const NUDGE_SETTLE_MS = 300;

const VIEW_SETTLE_MS = 200;

const isOnNode = ({ currentTarget, target }: React.MouseEvent): boolean =>
  target instanceof Element &&
  currentTarget.contains(target) &&
  !target.closest("a, button, .nodrag");

function landingOf(
  { toHandle, toNode }: FlowConnectionEnd,
  from: PaletteFrom,
  dropTarget: Element | null
): { handle: string | null; node: string } | null {
  if (toHandle?.id && toNode && toHandle.type !== from.type) {
    return { handle: toHandle.id, node: toNode.id };
  }
  const port = facingPort(dropTarget?.closest(".react-flow__handle"), from);
  const node =
    port.node ??
    dropTarget?.closest(".react-flow__node")?.getAttribute("data-id");
  return node ? { handle: port.handle, node } : null;
}

const PRO_OPTIONS = { hideAttribution: true };

type InsertTarget = { node: string; edge: string };

function sameInsertTarget(
  a: InsertTarget | null,
  b: InsertTarget | null
): boolean {
  if (a === null || b === null) {
    return a === b;
  }
  return a.edge === b.edge && a.node === b.node;
}

function liveChannelKey(
  channels: Record<string, { isPlaying: boolean }>
): string {
  return Object.keys(channels)
    .filter((channelId) => channels[channelId]?.isPlaying)
    .toSorted()
    .join(" ");
}

function isUntouchedViewport({ x, y, zoom }: FlowViewport): boolean {
  return x === 0 && y === 0 && zoom === 1;
}

function needsFit(
  tools: FitTools,
  wrapper: HTMLElement | null,
  viewport: FlowViewport
): boolean {
  return (
    isUntouchedViewport(viewport) || !anyNodeInView(tools, wrapper, viewport)
  );
}

function showView(
  tools: FitTools,
  wrapper: HTMLElement | null,
  isPhone: boolean,
  viewport: FlowViewport
): boolean {
  const isFitted = needsFit(tools, wrapper, viewport);
  if (isFitted) {
    fitPatch(tools, wrapper, isPhone);
  } else {
    void tools.setViewport(viewport);
  }
  return isFitted;
}

function sameViewport(left: FlowViewport, right: FlowViewport): boolean {
  return left.x === right.x && left.y === right.y && left.zoom === right.zoom;
}

type NodeChangeBatch = {
  dragging: Map<string, Point>;
  dropped: Map<string, Point>;
  removed: string[];
  selected: Set<string>;
  sizes: Map<string, Size>;
};

function removeCanvasNodes(nodeIds: string[]): boolean {
  if (nodeIds.length === 0) {
    return true;
  }
  const { graph } = nodeStore.state;
  if (!graph) {
    return false;
  }
  const edit = removeNodesHealed(graph, nodeIds);
  if (!edit.ok) {
    toast(edit.message);
    return false;
  }
  commitNodeGraph(() => edit.graph, nodeStore, "snapshot");
  return true;
}

function takeNudges(
  batch: NodeChangeBatch,
  draggingIds: Set<string>
): Map<string, Point> {
  const nudged = new Map<string, Point>();
  for (const id of batch.dragging.keys()) {
    draggingIds.add(id);
  }
  for (const [id, position] of batch.dropped) {
    if (!draggingIds.delete(id)) {
      nudged.set(id, position);
      batch.dropped.delete(id);
    }
  }
  return nudged;
}

type NudgeRun = { graph: NodeGraph; at: number };

function nudgeNodes(
  nudged: ReadonlyMap<string, Point>,
  run: RefObject<NudgeRun | null>
): void {
  if (nudged.size === 0) {
    return;
  }
  const at = performance.now();
  const last = run.current;
  const continues =
    last !== null &&
    at - last.at < NUDGE_SETTLE_MS &&
    nodeStore.state.graph === last.graph;
  commitNodeGraph(
    (latest) => moveNodes(latest, nudged),
    nodeStore,
    continues ? "amend" : "snapshot"
  );
  const { graph } = nodeStore.state;
  run.current = graph ? { at, graph } : null;
}

function foldNodeChange(batch: NodeChangeBatch, change: FlowNodeChange) {
  switch (change.type) {
    case "position": {
      if (!change.position) {
        return;
      }
      if (change.dragging) {
        batch.dragging.set(change.id, change.position);
        return;
      }
      batch.dragging.delete(change.id);
      batch.dropped.set(change.id, change.position);
      return;
    }
    case "dimensions": {
      if (change.dimensions) {
        batch.sizes.set(change.id, change.dimensions);
      }
      return;
    }
    case "select": {
      if (change.selected) {
        batch.selected.add(change.id);
      } else {
        batch.selected.delete(change.id);
      }
      return;
    }
    case "remove": {
      batch.removed.push(change.id);
      break;
    }
    default: {
      break;
    }
  }
}

function sameIds(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((id) => right.includes(id));
}

export type PortDrop = { nodeId: string; from: PaletteFrom; y: number };

function droppedPort(
  graph: NodeGraph | null,
  { from, nodeId }: PortDrop
): { handle: string; side: "source" | "target" } | null {
  const fromSource = from.type === "source";
  const cable = graph?.edges.find((edge) =>
    fromSource
      ? edge.source === from.node &&
        edge.sourceHandle === from.handle &&
        edge.target === nodeId
      : edge.target === from.node &&
        edge.targetHandle === from.handle &&
        edge.source === nodeId
  );
  if (!cable) {
    return null;
  }
  return fromSource
    ? { handle: cable.targetHandle, side: "target" }
    : { handle: cable.sourceHandle, side: "source" };
}

export type NodeCanvasProps = {
  reveal: { nodeId: string } | null;
  fitRequest: number;
  onFitHandled?: () => void;
  portDrop?: PortDrop | null;
  onPortDropHandled?: () => void;
  onOpenPalette: (request: PaletteRequest) => void;
  onOpenConnect: (nodeId: string) => void;
  isPhone?: boolean;
};

function useCables(
  graph: NodeGraph,
  selection: NodeSelection,
  insertTarget: string | null
) {
  const live = useSelector(playbackRuntimeStore, (state) =>
    liveChannelKey(state.channels)
  );
  const badges = useSelector(nodeBypasses);
  const unapplied = useSelector(unappliedModulation);
  const plan = compiledPlan(graph);
  return {
    edges: toFlowEdges(graph, {
      idleKeys: idleKeys(graph, plan, badges),
      insertTarget,
      liveLanes: new Set(live.split(" ")),
      mix: plan,
      selection,
      unappliedModulation: unapplied,
    }),
    roles: mergeRoles(graph, plan),
  };
}

const handleEdgesChange = (changes: FlowEdgeChangeset) => {
  const current = nodeStore.state.selection;
  const selected = new Set(current.edges);
  const removed: string[] = [];
  for (const change of changes) {
    if (change.type === "select") {
      if (change.selected) {
        selected.add(change.id);
      } else {
        selected.delete(change.id);
      }
    } else if (change.type === "remove") {
      removed.push(change.id);
    }
  }
  if (removed.length > 0) {
    commitNodeGraph(
      (latest) => removeEdges(latest, removed),
      nodeStore,
      "snapshot"
    );
  }
  const selectedEdges = [...selected].filter((id) => !removed.includes(id));
  if (!sameIds(selectedEdges, current.edges)) {
    setNodeSelection({
      edges: selectedEdges,
      nodes: nodeStore.state.selection.nodes,
    });
  }
};

const handleConnect = (connection: Connection) => {
  commitNodeGraph(
    (current) => connectNodes(current, connection),
    nodeStore,
    "snapshot"
  );
};

function Canvas({
  graph,
  reveal,
  fitRequest,
  onFitHandled,
  portDrop = null,
  onPortDropHandled,
  onOpenPalette,
  onOpenConnect,
  isPhone = false,
}: NodeCanvasProps & { graph: NodeGraph }) {
  const selection = useNodeSelection();
  const [dragPositions, setDragPositions] = useState<
    ReadonlyMap<string, Point>
  >(new Map());
  const [measured, setMeasured] = useState<ReadonlyMap<string, Size>>(
    new Map()
  );
  // oxlint-disable-next-line react/hook-use-state -- It's made once and never set.
  const [initialViewport] = useState(() => graph.viewport);
  const viewRef = useRef<FlowViewport>(initialViewport);
  const passingRef = useRef(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef<Set<string>>(new Set());
  const nudgeRunRef = useRef<NudgeRun | null>(null);
  const [insertTarget, setInsertTarget] = useState<InsertTarget | null>(null);
  const insertTargetRef = useRef<InsertTarget | null>(null);
  const probedRef = useRef<{ node: string; edge: string | null } | null>(null);
  const insertionCanceledRef = useRef<boolean>(false);
  const rewireRef = useRef<{ edge: string; graph: NodeGraph } | null>(null);
  const rewiring = (): { edge: string; graph: NodeGraph } | null =>
    rewireRef.current;
  const dragGraph = () => rewiring()?.graph ?? graph;
  const fitTools = useReactFlow();
  const {
    fitView,
    getInternalNode,
    getViewport,
    getZoom,
    isNodeIntersecting,
    screenToFlowPosition,
    setViewport,
  } = fitTools;
  const nodesInitialized = useNodesInitialized();
  const alignedRef = useRef(false);
  const farViewRef = useRef<FlowViewport | null>(null);
  const revealedRef = useRef<NodeCanvasProps["reveal"]>(null);
  const { edges, roles } = useCables(
    graph,
    selection,
    insertTarget?.edge ?? null
  );
  const byFinger = useByFinger();
  const [usedNode, setUsedNode] = useState<string | null>(null);
  const nodes = toFlowNodes(graph, {
    measured,
    mergeRoles: roles,
    movable: byFinger
      ? selection.nodes.filter((id) => id !== usedNode)
      : undefined,
    positions: dragPositions,
    selection,
  });

  const aimInsert = (target: InsertTarget | null) => {
    insertTargetRef.current = target;
    setInsertTarget((previous) =>
      sameInsertTarget(previous, target) ? previous : target
    );
  };

  const cancelInsertion = () => {
    insertionCanceledRef.current = true;
    probedRef.current = null;
    aimInsert(null);
  };

  const startInsertion = () => {
    insertionCanceledRef.current = false;
    probedRef.current = null;
    aimInsert(null);
  };

  const handleTouchMoveCapture = (event: React.TouchEvent) => {
    if (event.touches.length > 1) {
      cancelInsertion();
    }
  };

  const handleTouchStartCapture = (event: React.TouchEvent) => {
    if (event.touches.length === 1) {
      startInsertion();
    } else {
      cancelInsertion();
    }
  };

  const handleLostPointerCapture = (event: React.PointerEvent) => {
    if (event.buttons > 0) {
      cancelInsertion();
    }
  };

  const handleNodesChange = (changes: FlowNodeChangeset) => {
    const current = nodeStore.state.selection;
    const batch: NodeChangeBatch = {
      dragging: new Map(),
      dropped: new Map(),
      removed: [],
      selected: new Set(current.nodes),
      sizes: new Map(),
    };
    for (const change of changes) {
      foldNodeChange(batch, change);
    }
    const { dragging, dropped, removed, selected, sizes } = batch;
    const nudged = takeNudges(batch, draggingRef.current);
    if (dragging.size > 0 || dropped.size > 0) {
      setDragPositions((previous) => {
        const next = new Map(previous);
        for (const id of dropped.keys()) {
          next.delete(id);
        }
        for (const [id, position] of dragging) {
          next.set(id, position);
        }
        return next;
      });
    }
    if (sizes.size > 0) {
      setMeasured((previous) => new Map([...previous, ...sizes]));
    }
    if (dropped.size > 0) {
      const aimed: InsertTarget | null = insertTargetRef.current;
      const insert =
        !insertionCanceledRef.current && aimed && dropped.has(aimed.node)
          ? aimed
          : null;
      if (insert) {
        aimInsert(null);
        probedRef.current = null;
      }
      commitNodeGraph(
        (latest) => {
          const moved = moveNodes(latest, dropped);
          const edit =
            insert && insertNodeOnEdge(moved, insert.node, insert.edge);
          return edit?.ok ? edit.graph : moved;
        },
        nodeStore,
        "snapshot"
      );
    }
    nudgeNodes(nudged, nudgeRunRef);
    const removalAccepted = removeCanvasNodes(removed);
    const selectedNodes = (
      removalAccepted ? [...selected] : [...current.nodes]
    ).filter((id) =>
      nodeStore.state.graph?.nodes.some((node) => node.id === id)
    );
    if (!sameIds(selectedNodes, current.nodes)) {
      setNodeSelection({
        edges: nodeStore.state.selection.edges,
        nodes: selectedNodes,
      });
    }
  };

  const isValidConnection = (connection: FlowConnection | FlowEdge) => {
    const currentDrag = rewiring();
    const old = graph.edges.find((edge) => edge.id === currentDrag?.edge);
    const candidate = {
      source: connection.source,
      sourceHandle: connection.sourceHandle,
      target: connection.target,
      targetHandle: connection.targetHandle,
    };
    return canConnect(
      dragGraph(),
      old ? reconnectCandidate(dragGraph(), old, candidate) : candidate
    );
  };

  const handleConnectStart: FlowConnectStart = (
    _event,
    { handleId, handleType, nodeId }
  ) => {
    if (handleId && handleType && nodeId) {
      startConnectionHints(
        dragGraph(),
        { handle: handleId, node: nodeId, type: handleType },
        undefined,
        undefined,
        graph.edges.find((edge) => edge.id === rewiring()?.edge)
      );
    }
  };

  const saveView = useDebouncedCallback(
    (viewport: FlowViewport) => {
      if (sameViewport(viewport, viewRef.current)) {
        commitNodeGraph(
          (current) => setGraphViewport(current, viewport),
          nodeStore,
          "rebase"
        );
      }
    },
    { onUnmount: (saving) => saving.flush(), wait: VIEW_SETTLE_MS }
  );

  const handleMoveStart = (event: MouseEvent | TouchEvent | null) => {
    wrapperRef.current?.toggleAttribute(
      "data-moving",
      event !== null && event.type !== "wheel"
    );
  };

  const handleMoveEnd = (event: unknown, viewport: FlowViewport) => {
    wrapperRef.current?.removeAttribute("data-moving");
    viewRef.current = viewport;
    if (event) {
      passingRef.current = false;
    }
    if (!passingRef.current) {
      saveView(viewport);
    }
  };

  const handleReconnectStart = (_event: unknown, edge: FlowEdge) => {
    rewireRef.current = { edge: edge.id, graph: removeEdges(graph, [edge.id]) };
  };

  const refuse = (message: string) => {
    if (isPhone) {
      toast(message, { position: "top-center" });
    } else {
      toast(message);
    }
  };

  const rewire = (edgeId: string, connection: Connection) => {
    const edit = reconnectEdge(graph, edgeId, connection);
    if (!edit.ok) {
      refuse(edit.message);
      return;
    }
    commitNodeGraph(
      (current) => {
        const latest = reconnectEdge(current, edgeId, connection);
        return latest.ok ? latest.graph : current;
      },
      nodeStore,
      "snapshot"
    );
  };

  const handleReconnect = (edge: FlowEdge, connection: FlowConnection) => {
    rewire(edge.id, connection);
  };

  const unplugInSpace = (dropTarget: Element | null | undefined) => {
    const rewired = rewiring();
    if (rewired && dropTarget?.closest(".react-flow__pane")) {
      commitNodeGraph(
        (current) => removeEdges(current, [rewired.edge]),
        nodeStore,
        "snapshot"
      );
    }
  };

  const handleReconnectEnd = () => {
    rewireRef.current = null;
  };

  const dropOnto = (
    from: PaletteFrom,
    onNode: string,
    onPort: string | null
  ) => {
    const rewired = rewiring();
    const outcome = dropOnNode(dragGraph(), from, onNode, onPort);
    if ("connect" in outcome) {
      if (rewired) {
        rewire(rewired.edge, outcome.connect);
      } else {
        handleConnect(outcome.connect);
      }
    } else if (outcome.refuse) {
      refuse(outcome.refuse);
    }
  };

  const handleConnectEnd = (
    event: MouseEvent | TouchEvent,
    connection: FlowConnectionEnd
  ) => {
    clearConnectionHints();
    const { fromHandle, fromNode } = connection;
    if (connection.isValid || !(fromHandle?.id && fromNode)) {
      return;
    }
    const from: PaletteFrom = {
      handle: fromHandle.id,
      node: fromNode.id,
      type: fromHandle.type,
    };
    const pointer = pointerOf(event);
    const dropTarget = dropTargetOf(event, pointer);
    const portElement = dropTarget?.closest(".react-flow__handle");
    if (
      portElement?.getAttribute("data-nodeid") === from.node &&
      portElement?.getAttribute("data-handleid") === from.handle
    ) {
      return;
    }
    const landed = landingOf(connection, from, dropTarget);
    if (landed) {
      dropOnto(from, landed.node, landed.handle);
      return;
    }
    if (rewiring()) {
      unplugInSpace(dropTarget);
      return;
    }
    if ("changedTouches" in event) {
      return;
    }
    const entries =
      dropTarget?.closest(".react-flow__pane") &&
      paletteEntries(graph, { from, sinkSelection: true });
    if (!entries?.length) {
      return;
    }
    const drop = screenToFlowPosition(pointer);
    onOpenPalette({
      available: { entries, graph },
      drop,
      edge: from.type === "target" ? "right" : "left",
      from,
      position: { x: drop.x, y: drop.y - 20 },
    });
  };

  const handleClickConnectEnd = (event: MouseEvent | TouchEvent) => {
    const hints = clearConnectionHints();
    const { target } = event;
    const portElement =
      target instanceof Element ? target.closest(".react-flow__handle") : null;
    const onNode = portElement?.getAttribute("data-nodeid");
    const onHandle = portElement?.getAttribute("data-handleid");
    if (!(hints && onNode && onHandle)) {
      return;
    }
    const { from } = hints;
    if (onNode === from.node && onHandle === from.handle) {
      return;
    }
    const port = facingPort(portElement, from);
    const cable: Connection =
      from.type === "source"
        ? {
            source: from.node,
            sourceHandle: from.handle,
            target: onNode,
            targetHandle: onHandle,
          }
        : {
            source: onNode,
            sourceHandle: onHandle,
            target: from.node,
            targetHandle: from.handle,
          };
    if (port.handle && canConnect(graph, cable)) {
      return;
    }
    dropOnto(from, onNode, port.handle);
  };

  const handleNodeDrag = (
    event: MouseEvent | TouchEvent,
    node: { id: string },
    dragged: readonly { id: string }[]
  ) => {
    const latest = nodeStore.state.graph;
    if (
      insertionCanceledRef.current ||
      !latest ||
      dragged.length !== 1 ||
      !isLoose(latest, node.id)
    ) {
      probedRef.current = null;
      aimInsert(null);
      return;
    }
    const edge = cableAt(
      wrapperRef.current,
      screenToFlowPosition(pointerOf(event))
    );
    const probed = probedRef.current;
    if (probed?.node === node.id && probed.edge === edge) {
      return;
    }
    probedRef.current = { edge, node: node.id };
    aimInsert(
      edge && insertNodeOnEdge(latest, node.id, edge).ok
        ? { edge, node: node.id }
        : null
    );
  };

  const handleNodeDragStop = () => {
    probedRef.current = null;
    aimInsert(null);
  };

  const handleDoubleClick = (event: React.MouseEvent) => {
    if (
      !(event.target instanceof Element) ||
      event.target.closest(".react-flow__node, .react-flow__edge") ||
      !event.target.closest(".react-flow__pane")
    ) {
      return;
    }
    onOpenPalette({
      position: screenToFlowPosition({ x: event.clientX, y: event.clientY }),
    });
  };

  const handlePaneTap = (event: React.MouseEvent) => {
    const edge = cableAt(
      wrapperRef.current,
      screenToFlowPosition({ x: event.clientX, y: event.clientY })
    );
    if (edge) {
      setNodeSelection({ edges: [edge], nodes: [] });
    }
  };

  const handleNodeClick = (event: React.MouseEvent, { id }: { id: string }) =>
    setUsedNode(isOnNode(event) ? null : id);

  const handleNodeDoubleClick = (
    event: React.MouseEvent,
    { id }: { id: string }
  ) => {
    if (!isOnNode(event)) {
      return;
    }
    setUsedNode(id);
    const far = farViewRef.current;
    if (far && getZoom() > far.zoom) {
      farViewRef.current = null;
      void setViewport(far, { duration: 200 });
    } else if (getZoom() < NEAR_ZOOM) {
      farViewRef.current = getViewport();
      passingRef.current = false;
      void fitView({ ...FIT_VIEW_OPTIONS, duration: 200, nodes: [{ id }] });
    }
  };

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the C key, which opens the Connect… dialog on the focused node, or with none focused on the one selected
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.key.toLowerCase() !== "c" ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.defaultPrevented ||
        !isCanvasKey(event.target, wrapperRef.current)
      ) {
        return;
      }
      const focused =
        event.target instanceof Element
          ? event.target.closest(".react-flow__node")?.getAttribute("data-id")
          : null;
      const { nodes: selected } = nodeStore.state.selection;
      const nodeId = focused ?? (selected.length === 1 ? selected[0] : null);
      if (!nodeId) {
        return;
      }
      event.preventDefault();
      onOpenConnect(nodeId);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onOpenConnect]);

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the P key, which puts two selected FX in series side by side (Split → both → Merge), and S, which puts them back, each as one undo step
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if (
        !(key === "p" || key === "s") ||
        event.repeat ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.defaultPrevented ||
        !isCanvasKey(event.target, wrapperRef.current)
      ) {
        return;
      }
      const selected = nodeStore.state.selection;
      const current = nodeStore.state.graph;
      if (!current || selected.nodes.length === 0) {
        return;
      }
      event.preventDefault();
      const edit = SERIES_PARALLEL_EDITS[key](current, selected);
      if (!edit.ok) {
        toast(edit.message);
        return;
      }
      commitNodeGraph(() => edit.graph, nodeStore, "snapshot");
      setNodeSelection(edit.selection);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the ports that a drag lights up, which don't stay lit when the canvas goes in the middle of it
  useEffect(
    () => () => {
      clearConnectionHints();
    },
    []
  );

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- React Flow's first fit, which centres an untouched patch: it is redone once the nodes are measured, so that a tall one opens on its top on a phone
  useEffect(() => {
    if (!nodesInitialized || alignedRef.current) {
      return;
    }
    alignedRef.current = true;
    if (!reveal && needsFit(fitTools, wrapperRef.current, initialViewport)) {
      passingRef.current = true;
      fitPatch(fitTools, wrapperRef.current, isPhone);
    }
  }, [fitTools, initialViewport, isPhone, nodesInitialized, reveal]);

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the size of the canvas: turning a phone can leave the whole patch outside of it, and with "reduce motion" the CSS lets it change frames later
  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) {
      return;
    }
    const observer = new ResizeObserver(() => {
      const saved = nodeStore.state.graph?.viewport;
      if (saved && alignedRef.current) {
        passingRef.current = showView(fitTools, wrapper, isPhone, saved);
      }
    });
    observer.observe(wrapper);
    return () => observer.disconnect();
  }, [fitTools, isPhone]);

  const { x: viewX, y: viewY, zoom: viewZoom } = graph.viewport;
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- React Flow's view: a patch replaced in place, as an import does, brings its own
  useEffect(() => {
    const viewport = { x: viewX, y: viewY, zoom: viewZoom };
    if (sameViewport(viewport, viewRef.current)) {
      return;
    }
    const frame = requestAnimationFrame(() => {
      farViewRef.current = null;
      viewRef.current = viewport;
      passingRef.current = showView(
        fitTools,
        wrapperRef.current,
        isPhone,
        viewport
      );
    });
    return () => cancelAnimationFrame(frame);
  }, [fitTools, isPhone, viewX, viewY, viewZoom]);

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- React Flow's view: a template load can move everything, so it is fitted once
  useEffect(() => {
    if (fitRequest === 0) {
      return;
    }
    const frame = requestAnimationFrame(() => {
      farViewRef.current = null;
      passingRef.current = false;
      fitPatch(fitTools, wrapperRef.current, isPhone, 200);
      onFitHandled?.();
    });
    return () => cancelAnimationFrame(frame);
  }, [fitRequest, fitTools, isPhone, onFitHandled]);

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the F key, which fits the patch in view, unless typing or inside a menu or dialog
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.key.toLowerCase() !== "f" ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.defaultPrevented
      ) {
        return;
      }
      if (isShortcutIgnored(event.target)) {
        return;
      }
      event.preventDefault();
      passingRef.current = false;
      fitPatch(fitTools, wrapperRef.current, isPhone, 200);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [fitTools, isPhone]);

  useCableSurgeryShortcuts({
    canvasRef: wrapperRef,
    onInsertInto: onOpenPalette,
  });

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- React Flow's measures: a node picked for a cable let go in space moves, so that its port is level with where that was. It stays the one undo step that added it
  useEffect(() => {
    const ports =
      portDrop && getInternalNode(portDrop.nodeId)?.internals.handleBounds;
    if (!(nodesInitialized && portDrop && ports)) {
      return;
    }
    onPortDropHandled?.();
    const port = droppedPort(nodeStore.state.graph, portDrop);
    const handle =
      port && ports[port.side]?.find((entry) => entry.id === port.handle);
    if (!handle) {
      return;
    }
    const y = portDrop.y - (handle.y + handle.height / 2);
    commitNodeGraph(
      (current) => {
        const node = current.nodes.find(
          (entry) => entry.id === portDrop.nodeId
        );
        return node
          ? moveNodes(current, new Map([[node.id, { x: node.position.x, y }]]))
          : current;
      },
      nodeStore,
      "rebase"
    );
  }, [getInternalNode, nodesInitialized, onPortDropHandled, portDrop]);

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- React Flow's view, which pans to a node added out of it once that is measured, as a tall one isn't in view by its top edge
  useEffect(() => {
    const frame = wrapperRef.current?.getBoundingClientRect();
    if (
      !(nodesInitialized && reveal && frame) ||
      revealedRef.current === reveal ||
      getInternalNode(reveal.nodeId)?.measured.height === undefined
    ) {
      return;
    }
    revealedRef.current = reveal;
    const node = { id: reveal.nodeId };
    const { height, width } = frame;
    const shown = shownArea(
      { height: height - HINT_CLEARANCE, width },
      getViewport()
    );
    if (!isNodeIntersecting(node, shown, false)) {
      passingRef.current = false;
      const zoom = getZoom();
      void fitView({
        duration: 250,
        maxZoom: zoom,
        minZoom: zoom,
        nodes: [node],
      });
    }
  }, [
    fitView,
    getInternalNode,
    getViewport,
    getZoom,
    isNodeIntersecting,
    nodesInitialized,
    reveal,
  ]);

  return (
    <div
      className="absolute inset-0"
      onLostPointerCapture={handleLostPointerCapture}
      onMouseDownCapture={startInsertion}
      onPointerCancelCapture={cancelInsertion}
      onTouchCancelCapture={cancelInsertion}
      onTouchMoveCapture={handleTouchMoveCapture}
      onTouchStartCapture={handleTouchStartCapture}
      ref={wrapperRef}
    >
      <ReactFlow
        ariaLabelConfig={NODE_ARIA_LABELS}
        connectionMode={ConnectionMode.Strict}
        connectionDragThreshold={DRAG_THRESHOLD}
        connectionRadius={40}
        defaultViewport={initialViewport}
        deleteKeyCode={null}
        edges={edges}
        edgeTypes={edgeTypes}
        fitView={isUntouchedViewport(initialViewport)}
        fitViewOptions={isPhone ? PHONE_FIT_VIEW_OPTIONS : FIT_VIEW_OPTIONS}
        isValidConnection={isValidConnection}
        maxZoom={1.5}
        minZoom={0.25}
        nodeDragThreshold={DRAG_THRESHOLD}
        nodes={nodes}
        nodeTypes={nodeTypes}
        onClickConnectEnd={handleClickConnectEnd}
        onClickConnectStart={handleConnectStart}
        onConnect={handleConnect}
        onConnectEnd={handleConnectEnd}
        onConnectStart={handleConnectStart}
        onDoubleClick={handleDoubleClick}
        onEdgesChange={handleEdgesChange}
        onMoveEnd={handleMoveEnd}
        onMoveStart={handleMoveStart}
        onNodeClick={handleNodeClick}
        onNodeDoubleClick={handleNodeDoubleClick}
        onNodeDrag={handleNodeDrag}
        onNodeDragStop={handleNodeDragStop}
        onNodesChange={handleNodesChange}
        onPaneClick={byFinger ? handlePaneTap : undefined}
        onReconnect={handleReconnect}
        onReconnectEnd={handleReconnectEnd}
        onReconnectStart={handleReconnectStart}
        panActivationKeyCode={null}
        proOptions={PRO_OPTIONS}
        zoomOnDoubleClick={false}
      />
    </div>
  );
}

export default function NodeCanvas(props: NodeCanvasProps) {
  const graph = useNodeGraph();
  if (!graph) {
    return null;
  }
  return (
    <ReactFlowProvider>
      <FlowPortsRoot>
        <Canvas graph={graph} {...props} />
      </FlowPortsRoot>
    </ReactFlowProvider>
  );
}
