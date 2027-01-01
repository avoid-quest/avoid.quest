import { Store, useSelector } from "@tanstack/react-store";

import { getNodeGraphReadOnlyVersion } from "./schema";
import type { NodeGraph, NodeGraphMigration } from "./schema";

export type NodeSelection = {
  nodes: readonly string[];
  edges: readonly string[];
};

export type NodeHistory = {
  past: readonly NodeGraph[];
  present: NodeGraph | null;
  future: readonly NodeGraph[];
};

export type NodeStoreState = {
  graph: NodeGraph | null;
  readOnlyVersion: number | null;
  selection: NodeSelection;
  history: NodeHistory;
};

export type NodeStore = Store<NodeStoreState>;

export type NodeCommitHistory = "snapshot" | "amend" | "rebase";

export const NODE_HISTORY_LIMIT = 100;

const EMPTY_SELECTION: NodeSelection = { edges: [], nodes: [] };

function freshHistory(graph: NodeGraph | null): NodeHistory {
  return { future: [], past: [], present: graph };
}

export function createNodeStore(graph: NodeGraph | null = null): NodeStore {
  const readOnlyVersion = getNodeGraphReadOnlyVersion(graph);
  const editableGraph = readOnlyVersion === null ? graph : null;
  return new Store<NodeStoreState>({
    graph: editableGraph,
    history: freshHistory(editableGraph),
    readOnlyVersion,
    selection: EMPTY_SELECTION,
  });
}

export const nodeStore = createNodeStore();

export function getRetainedNodeGraphs(
  state: NodeStoreState = nodeStore.state
): ReadonlySet<NodeGraph> {
  return new Set(
    [
      state.graph,
      state.history.present,
      ...state.history.past,
      ...state.history.future,
    ].filter((graph): graph is NodeGraph => graph !== null)
  );
}

function pruneSelection(
  selection: NodeSelection,
  graph: NodeGraph
): NodeSelection {
  const nodeIds = new Set(graph.nodes.map((node) => node.id));
  const edgeIds = new Set(graph.edges.map((edge) => edge.id));
  const nodes = selection.nodes.filter((id) => nodeIds.has(id));
  const edges = selection.edges.filter((id) => edgeIds.has(id));
  return nodes.length === selection.nodes.length &&
    edges.length === selection.edges.length
    ? selection
    : { edges, nodes };
}

function checkpoint(state: NodeStoreState): NodeHistory {
  const { history, graph } = state;
  if (graph === history.present) {
    return history;
  }
  const past = history.present ? [...history.past, history.present] : [];
  return {
    future: [],
    past: past.slice(-NODE_HISTORY_LIMIT),
    present: graph,
  };
}

export function loadNodeGraph(
  graph: NodeGraph | null,
  store: NodeStore = nodeStore,
  readOnlyVersion: number | null = getNodeGraphReadOnlyVersion(graph)
): void {
  const editableGraph = readOnlyVersion === null ? graph : null;
  store.setState(() => ({
    graph: editableGraph,
    history: freshHistory(editableGraph),
    readOnlyVersion,
    selection: EMPTY_SELECTION,
  }));
}

export function adoptNodeGraph(
  graph: NodeGraph,
  store: NodeStore = nodeStore
): void {
  store.setState((state) => ({
    graph,
    history: freshHistory(graph),
    readOnlyVersion: null,
    selection: pruneSelection(state.selection, graph),
  }));
}

export function loadNodeGraphMigration(
  migration: NodeGraphMigration,
  store: NodeStore = nodeStore
): void {
  loadNodeGraph(
    migration.status === "ok" ? migration.graph : null,
    store,
    migration.status === "read-only" ? migration.version : null
  );
}

function joinsNewestStep({ graph, history }: NodeStoreState): boolean {
  return graph === history.present && history.future.length === 0;
}

function rebaseHistory(
  history: NodeHistory,
  update: (graph: NodeGraph) => NodeGraph,
  current: NodeGraph,
  graph: NodeGraph
): NodeHistory {
  let changed = false;
  const rebase = (entry: NodeGraph) => {
    const next = entry === current ? graph : update(entry);
    changed ||= next !== entry;
    return next;
  };
  const rebased: NodeHistory = {
    future: history.future.map(rebase),
    past: history.past.map(rebase),
    present: history.present && rebase(history.present),
  };
  return changed ? rebased : history;
}

export function commitNodeGraph(
  update: (graph: NodeGraph) => NodeGraph,
  store: NodeStore = nodeStore,
  history?: NodeCommitHistory
): boolean {
  const current = store.state.graph;
  if (!current || store.state.readOnlyVersion !== null) {
    return false;
  }
  const graph = update(current);
  if (graph === current) {
    if (history === "rebase") {
      const rebased = rebaseHistory(
        store.state.history,
        update,
        current,
        graph
      );
      if (rebased !== store.state.history) {
        store.setState((state) => ({ ...state, history: rebased }));
      }
    }
    return true;
  }
  store.setState((state) => {
    const next = { ...state, graph };
    if (history === "amend" && joinsNewestStep(state)) {
      next.history = { ...state.history, present: graph };
    } else if (history === "snapshot" || history === "amend") {
      const before = checkpoint(state);
      next.history = checkpoint({ ...state, graph, history: before });
    } else if (history === "rebase") {
      next.history = rebaseHistory(state.history, update, current, graph);
    }
    return { ...next, selection: pruneSelection(state.selection, graph) };
  });
  return true;
}

export function snapshotNodeGraph(store: NodeStore = nodeStore): void {
  if (store.state.graph === store.state.history.present) {
    return;
  }
  store.setState((state) => ({ ...state, history: checkpoint(state) }));
}

export function undoNodeGraph(store: NodeStore = nodeStore): boolean {
  if (store.state.readOnlyVersion !== null) {
    return false;
  }
  const history = checkpoint(store.state);
  const previous = history.past.at(-1);
  if (!(previous && history.present)) {
    return false;
  }
  const { present } = history;
  store.setState((state) => ({
    ...state,
    graph: previous,
    history: {
      future: [present, ...history.future],
      past: history.past.slice(0, -1),
      present: previous,
    },
    selection: pruneSelection(state.selection, previous),
  }));
  return true;
}

export function redoNodeGraph(store: NodeStore = nodeStore): boolean {
  if (store.state.readOnlyVersion !== null) {
    return false;
  }
  const { graph, history } = store.state;
  const [next, ...future] = history.future;
  if (!(next && graph) || graph !== history.present) {
    return false;
  }
  store.setState((state) => ({
    ...state,
    graph: next,
    history: {
      future,
      past: [...history.past, graph].slice(-NODE_HISTORY_LIMIT),
      present: next,
    },
    selection: pruneSelection(state.selection, next),
  }));
  return true;
}

export function setNodeSelection(
  selection: NodeSelection,
  store: NodeStore = nodeStore
): void {
  store.setState((state) => ({ ...state, selection }));
}

export function useNodeGraph(store: NodeStore = nodeStore): NodeGraph | null {
  return useSelector(store, (state) => state.graph);
}

export function useNodeReadOnlyVersion(
  store: NodeStore = nodeStore
): number | null {
  return useSelector(store, (state) => state.readOnlyVersion);
}

export function useNodeSelection(store: NodeStore = nodeStore): NodeSelection {
  return useSelector(store, (state) => state.selection);
}

export function useNodeHistory(store: NodeStore = nodeStore): {
  canUndo: boolean;
  canRedo: boolean;
} {
  const canUndo = useSelector(
    store,
    ({ graph, history }) =>
      history.past.length > 0 ||
      (graph !== history.present && history.present !== null)
  );
  const canRedo = useSelector(
    store,
    ({ graph, history }) =>
      history.future.length > 0 && graph === history.present
  );
  return { canRedo, canUndo };
}
