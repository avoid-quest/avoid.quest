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
/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers */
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
  // Every drawn effect shares one node, and every split another; sources
  // and outputs come last.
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

/**
 * A cable out of a split draws as a branch, with its tag and controls; a
 * cable into a sidechain as a key, amber and long-dashed.
 */
const edgeTypes = {
  branch: BranchEdge,
  control: ControlEdge,
  key: KeyEdge,
} satisfies FlowEdgeTypes;

/** P and S: series ⇄ parallel on the selected FX. */
const SERIES_PARALLEL_EDITS = {
  p: seriesToParallel,
  s: parallelToSeries,
} as const;

/** How far a hand may slip, in px, and it is still a click or a tap. */
const DRAG_THRESHOLD = 5;

const FIT_VIEW_OPTIONS = { maxZoom: 1, padding: "8.3%" } as const;
/** Smaller than this, a whole patch on a phone is only a drawing of itself. */
const PHONE_FIT_VIEW_OPTIONS = {
  maxZoom: 1,
  minZoom: 0.48,
  padding: "16px",
} as const;
/** Of a patch too big for that, a phone shows a part that reads well. */
const PHONE_PART = { margin: 16, zoom: 0.6 };
/** The canvas hint's strip along the bottom, kept clear by a reveal. */
const HINT_CLEARANCE = 32;
/** Further out than this, a double click comes close to a node. */
const NEAR_ZOOM = 0.9;

/**
 * Where a phone's view opens: on the whole patch with Speakers in it, or, if
 * that is too big, on its top and left, where the first sources are.
 */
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

/** The part of the patch that shows in a canvas of a size. */
const shownArea = (
  { width, height }: Size,
  { x, y, zoom }: FlowViewport
): FlowRect => ({
  height: height / zoom,
  width: width / zoom,
  x: -x / zoom,
  y: -y / zoom,
});

/** Whether any node shows in `wrapper` at `viewport`; a canvas without a size can't tell, so it says yes. */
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

/** Fits the patch in view, on a phone as far as one can still read it. */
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

/**
 * Arrow-key nudges of a selected node less than this far apart are one undo
 * step: a held arrow repeats about 30 times a second, and a step per nudge
 * would push the whole undo history out.
 */
export const NUDGE_SETTLE_MS = 300;

/**
 * How long a view rests before the patch keeps it. A node or a cable held
 * near the edge pans the canvas at every frame.
 */
const VIEW_SETTLE_MS = 200;

/** Whether a click on a node is one on the node itself, not on a control or a menu of it. */
const isOnNode = ({ currentTarget, target }: React.MouseEvent): boolean =>
  target instanceof Element &&
  currentTarget.contains(target) &&
  !target.closest("a, button, .nodrag");

/**
 * The port that a cable was let go on, or the one that React Flow snapped to within reach. On the
 * body of a node there is no port yet.
 */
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

/** No React Flow attribution in the canvas corner. */
const PRO_OPTIONS = { hideAttribution: true };

/** A loose node dragged over a cable it can go into. */
type InsertTarget = { node: string; edge: string };

/**
 * Whether two insert aims are the same. Plain checks rather than optional
 * chaining: the React Compiler bails out of the whole Canvas on an
 * optional-chained comparison inside a ternary test.
 */
function sameInsertTarget(
  a: InsertTarget | null,
  b: InsertTarget | null
): boolean {
  if (a === null || b === null) {
    return a === b;
  }
  return a.edge === b.edge && a.node === b.node;
}

/** The playing channel ids, sorted and space-joined for a cheap compare. */
function liveChannelKey(
  channels: Record<string, { isPlaying: boolean }>
): string {
  return Object.keys(channels)
    .filter((channelId) => channels[channelId]?.isPlaying)
    .toSorted()
    .join(" ");
}

/** A patch never panned or zoomed still has the template's viewport. */
function isUntouchedViewport({ x, y, zoom }: FlowViewport): boolean {
  return x === 0 && y === 0 && zoom === 1;
}

/**
 * An untouched patch opens fitted, and so does one whose saved view shows
 * none of it, e.g. a view saved on a wider screen or a phone since turned.
 */
function needsFit(
  tools: FitTools,
  wrapper: HTMLElement | null,
  viewport: FlowViewport
): boolean {
  return (
    isUntouchedViewport(viewport) || !anyNodeInView(tools, wrapper, viewport)
  );
}

/** Shows `viewport`, or else the fitted patch; says whether it had to fit. */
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

/** React Flow's node changes, folded into what the canvas keeps or commits. */
type NodeChangeBatch = {
  /** Positions mid-drag, shown but not yet committed. */
  dragging: Map<string, Point>;
  /** Positions where a drag stopped, committed to the patch. */
  dropped: Map<string, Point>;
  removed: string[];
  selected: Set<string>;
  sizes: Map<string, Size>;
};

/** A refused React Flow removal keeps the controlled graph and selection. */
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

/**
 * Takes the positions React Flow let go of without having dragged them out
 * of `batch.dropped` and returns them: arrow-key nudges, not drops.
 * `draggingIds` tracks the nodes mid-drag across batches.
 */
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

/** The last arrow-key nudge: the patch it left, and when. */
type NudgeRun = { graph: NodeGraph; at: number };

/**
 * Moves nudged nodes, if any. A nudge is an undo step at once, so no later
 * edit (a knob dragged right after) can fold into it. The next nudge of a
 * run joins that step while nothing else has been committed since.
 */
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

/** A node picked for a cable let go in space, to move level with the drop. */
export type PortDrop = { nodeId: string; from: PaletteFrom; y: number };

/**
 * The port on `nodeId` that the cable from `from` plugs into, as React
 * Flow measured it: its handle, and which side's handles it is among.
 */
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
  /** A Station the search bar just added; the view pans to it if hidden. */
  reveal: { nodeId: string } | null;
  /**
   * Bumped to fit the patch in view, e.g. after a template loads. A
   * request is fitted once, then handed back through `onFitHandled`, so a
   * canvas mounted again (a phone back on Patch) keeps its pan and zoom.
   */
  fitRequest: number;
  onFitHandled?: () => void;
  /** A node picked for a cable let go in space; handed back once level. */
  portDrop?: PortDrop | null;
  onPortDropHandled?: () => void;
  /** Opens the add-node palette: double-click, or a cable dropped in space. */
  onOpenPalette: (request: PaletteRequest) => void;
  /** C on a focused node opens the keyboard Connect… dialog for it. */
  onOpenConnect: (nodeId: string) => void;
  /** A phone fits the patch no smaller than a readable zoom. */
  isPhone?: boolean;
};

/**
 * The patch's cables, and what the compiler made of each Merge, for its
 * in-lane badge. A hook of its own, with the stores asked first: only so
 * does the React Compiler keep them while a node is dragged.
 */
function useCables(
  graph: NodeGraph,
  selection: NodeSelection,
  insertTarget: string | null
) {
  // Only which lanes play, as a string: a buffering flag or an error on one
  // Station must not re-render every cable.
  const live = useSelector(playbackRuntimeStore, (state) =>
    liveChannelKey(state.channels)
  );
  const badges = useSelector(nodeBypasses);
  // The runtime's, on each modulation cable, for its "not applied" tag.
  const unapplied = useSelector(unappliedModulation);
  // The compiler's verdict, too, on each key cable, for its idle tag, and on
  // what a solo silences, for the glow.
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
  // Read once: React Flow takes its starting viewport only on mount.
  // oxlint-disable-next-line react/hook-use-state -- It's made once and never set.
  const [initialViewport] = useState(() => graph.viewport);
  // The view the canvas opened on or last settled on. The patch's own
  // viewport differing from it was set elsewhere, e.g. by an import.
  const viewRef = useRef<FlowViewport>(initialViewport);
  // Whether the canvas shows a fit of its own, for this screen only. It isn't
  // saved, so the listener's view is back when the phone is turned back.
  const passingRef = useRef(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  // The nodes React Flow is dragging. A node it lets go of without having
  // dragged it was nudged with the arrow keys.
  const draggingRef = useRef<Set<string>>(new Set());
  const nudgeRunRef = useRef<NudgeRun | null>(null);
  // The cable a dragged node would go into if let go now: state to
  // highlight it, a ref for the drop, which reads it in the same event.
  const [insertTarget, setInsertTarget] = useState<InsertTarget | null>(null);
  const insertTargetRef = useRef<InsertTarget | null>(null);
  const probedRef = useRef<{ node: string; edge: string | null } | null>(null);
  const insertionCanceledRef = useRef<boolean>(false);
  // A cable end being dragged to rewire it: the cable, and the patch
  // without it, which that drag's verdicts and drop are taken on.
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
  // The view that a double click on a node left.
  const farViewRef = useRef<FlowViewport | null>(null);
  const revealedRef = useRef<NodeCanvasProps["reveal"]>(null);
  const { edges, roles } = useCables(
    graph,
    selection,
    insertTarget?.edge ?? null
  );
  const byFinger = useByFinger();
  // The node that a tap used, e.g. its Play, or came close to. A finger pans
  // from it, as from any other, until it taps the node itself to move it.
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

  // React Flow aborts a multi-touch drag without calling onNodeDragStop,
  // but still emits its final position changes. Cancel before those arrive.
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
    // Touch implicitly releases capture after pointerup, before touchend.
    // That normal release must still allow React Flow to commit the drop.
    if (event.buttons > 0) {
      cancelInsertion();
    }
  };

  // React Flow can call onNodesChange and onEdgesChange back to back in one
  // event (select a node, deselect a cable), so each handler reads the
  // current selection and state instead of this render's copy.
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
    // Positions persist on drag stop, not on every pointer move, and each
    // drag is one undo step. Let go over a cable, the node goes into it in
    // that same step.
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

  // The drag's verdicts, taken when it started; React Flow asks on every
  // pointer move near a port.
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

  // Every port's verdict on the cable, once per drag: ports light up or
  // lock by it until the drag ends.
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

  const handleConnect = (connection: Connection) => {
    commitNodeGraph(
      (current) => connectNodes(current, connection),
      nodeStore,
      "snapshot"
    );
  };

  const saveView = useDebouncedCallback(
    (viewport: FlowViewport) => {
      // Another tab's patch, or an import, may have brought its own view since.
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

  // While a hand moves it, the patch is a layer that the browser only shifts
  // (node-mode.css). Not for a wheel: a layer stays blurred until it rests.
  const handleMoveStart = (event: MouseEvent | TouchEvent | null) => {
    wrapperRef.current?.toggleAttribute(
      "data-moving",
      event !== null && event.type !== "wheel"
    );
  };

  // The viewport persists when a pan, zoom or fit settles; it is never an
  // undo step of its own.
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

  // Rewire: drag either end of a cable onto another port. The old cable
  // goes and the new one comes in one undo step; a port that refuses says
  // why, as a new cable's would.
  const handleReconnectStart = (_event: unknown, edge: FlowEdge) => {
    rewireRef.current = { edge: edge.id, graph: removeEdges(graph, [edge.id]) };
  };

  // A refusal says why. On a phone it shows at the top, clear of the
  // node being wired and the canvas hint.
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

  // A cable end let go in space unplugs the cable, as in Pure Data.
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

  // Let go on a port, that port decides; on the body, the one port that
  // fits. A refusal says why in one toast, e.g. feedback or a locked
  // port's own reason.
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

  // A cable dropped on a node connects when exactly one of its ports fits,
  // and one refused by a port or a node says why; dropped on empty space,
  // it opens the palette narrowed to what fits.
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
      // Let go where it started: nothing to explain.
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
      // A finger beside a port wanted to pan. It adds nodes with the +.
      return;
    }
    const entries =
      dropTarget?.closest(".react-flow__pane") &&
      paletteEntries(graph, { from, sinkSelection: true });
    if (!entries?.length) {
      return;
    }
    const drop = screenToFlowPosition(pointer);
    // A node feeding an input sits left of the cursor, one fed by an output
    // right of it, so its port lands where the cable was let go.
    // It lands a little above, then moves level once measured.
    onOpenPalette({
      available: { entries, graph },
      drop,
      edge: from.type === "target" ? "right" : "left",
      from,
      position: { x: drop.x, y: drop.y - 20 },
    });
  };

  // Tap-then-tap: the first tap lights the ports as a drag does. React
  // Flow connects a second tap the ports allow; one they refuse is let go
  // on that port, so it says why or takes the node's one fitting port.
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
      // The first port tapped again: the tap is taken back.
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
      // React Flow has connected it already.
      return;
    }
    dropOnto(from, onNode, port.handle);
  };

  // A lone loose node dragged over a cable it fits into lights that cable;
  // each cable is checked once per hover, not on every pointer move.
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

  // A finger goes through the cables, so its tap on one lands behind it.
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

  // Comes close to a node, and from there back to where one was.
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
        // A held key would flip the pair back or toast a refusal per repeat.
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
    // A pending reveal pans to its node instead, and a persisted viewport that
    // shows the patch stays.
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
      // Until the nodes are measured, the effect above has yet to open the patch.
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
    // A frame for the new patch's nodes to be measured.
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

  // Delete heals, B bypasses, I inserts into a cable and Cmd+D duplicates.
  // React Flow's own delete key would listen on the whole document, so a
  // Backspace in the Stage, the Rack or a dialog deleted the selection.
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

/** The patch canvas. Lives in its own client chunk with React Flow. */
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
