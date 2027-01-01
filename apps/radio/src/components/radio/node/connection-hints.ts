import { Store, useSelector } from "@tanstack/react-store";

import { connectableHandles, portKey } from "@/lib/node-graph/palette";
import type { PaletteFrom } from "@/lib/node-graph/palette";
import type { GraphEdge, NodeGraph } from "@/lib/node-graph/schema";
import { connectionVerdict } from "@/lib/node-graph/validate";
import type {
  Connection,
  ValidateOptions,
  Verdict,
} from "@/lib/node-graph/validate";

export type ConnectionHints = {
  from: PaletteFrom;
  graph: NodeGraph;
  verdicts: ReadonlyMap<string, Verdict>;
};

export type ConnectionHintStore = Store<ConnectionHints | null>;

export const connectionHints: ConnectionHintStore =
  new Store<ConnectionHints | null>(null);

export function startConnectionHints(
  graph: NodeGraph,
  from: PaletteFrom,
  options?: ValidateOptions,
  store: ConnectionHintStore = connectionHints,
  reconnecting?: GraphEdge
): void {
  store.setState(() => ({
    from,
    graph,
    verdicts: connectableHandles(graph, from, options, reconnecting),
  }));
}

export function clearConnectionHints(
  store: ConnectionHintStore = connectionHints
): ConnectionHints | null {
  const hints = store.state;
  store.setState(() => null);
  return hints;
}

function hintedVerdict(
  hints: ConnectionHints | null,
  graph: NodeGraph,
  connection: Connection
): Verdict | undefined {
  if (!hints || hints.graph !== graph) {
    return;
  }
  const { from } = hints;
  const fromSource = from.type === "source";
  const [node, handle] = fromSource
    ? [connection.source, connection.sourceHandle]
    : [connection.target, connection.targetHandle];
  if (node !== from.node || handle !== from.handle) {
    return;
  }
  const other = fromSource
    ? portKey(connection.target, connection.targetHandle ?? "")
    : portKey(connection.source, connection.sourceHandle ?? "");
  return hints.verdicts.get(other);
}

export function canConnect(
  graph: NodeGraph,
  connection: Connection,
  options?: ValidateOptions,
  store: ConnectionHintStore = connectionHints
): boolean {
  return (
    hintedVerdict(store.state, graph, connection) ??
    connectionVerdict(graph, connection, options)
  ).ok;
}

export function readPortHint(
  hints: ConnectionHints | null,
  dragFrom: string | null,
  key: string
): Verdict | undefined {
  if (!(hints && dragFrom === portKey(hints.from.node, hints.from.handle))) {
    return;
  }
  return hints.verdicts.get(key);
}

export function usePortHint(
  dragFrom: string | null,
  key: string,
  store: ConnectionHintStore = connectionHints
): Verdict | undefined {
  return useSelector(store, (hints) => readPortHint(hints, dragFrom, key));
}
