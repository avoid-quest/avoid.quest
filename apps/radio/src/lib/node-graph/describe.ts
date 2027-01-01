import { findPort, getNodeDefinition } from "./catalogue";
import type { NodePort } from "./catalogue";
import { isRadioSourceNode } from "./schema";
import type { GraphEdge, GraphNode, NodeGraph } from "./schema";
import { parseHandleId } from "./validate";

export function nodeLabel(node: GraphNode | undefined): string {
  if (!node) {
    return "Missing node";
  }
  if (isRadioSourceNode(node)) {
    return (
      node.data.radio?.name ?? `Empty ${getNodeDefinition(node.type).name}`
    );
  }
  if (
    (node.type === "deviceIn" || node.type === "deviceOut") &&
    node.data.deviceId !== null &&
    node.data.deviceLabel
  ) {
    return node.data.deviceLabel;
  }
  return getNodeDefinition(node.type).name;
}

function portOf(
  node: GraphNode | undefined,
  handle: string | null | undefined
): NodePort | undefined {
  const parsed = parseHandleId(handle);
  if (!(node && parsed)) {
    return;
  }
  return findPort(node.type, parsed.direction, parsed.kind, parsed.name);
}

function sentence(label: string): string {
  return label.length > 1 ? label.toLowerCase() : label;
}

function portPhrase(port: NodePort | undefined): string {
  if (!port) {
    return "port";
  }
  if (port.direction === "out") {
    return port.id === "main" ? port.kind : sentence(port.label);
  }
  return port.id === "main" ? "input" : `${sentence(port.label)} input`;
}

export function portName(port: NodePort): string {
  const phrase =
    port.direction === "out" && port.id === "main"
      ? `${port.kind} out`
      : portPhrase(port);
  return phrase.charAt(0).toUpperCase() + phrase.slice(1);
}

export function endLabel(
  node: GraphNode | undefined,
  handle: string | null | undefined
): string {
  return `${nodeLabel(node)} ${portPhrase(portOf(node, handle))}`;
}

export function edgeLabel(
  graph: Pick<NodeGraph, "nodes">,
  edge: Pick<GraphEdge, "source" | "sourceHandle" | "target" | "targetHandle">
): string {
  const source = graph.nodes.find((node) => node.id === edge.source);
  const target = graph.nodes.find((node) => node.id === edge.target);
  return `${endLabel(source, edge.sourceHandle)} to ${endLabel(target, edge.targetHandle)}`;
}
