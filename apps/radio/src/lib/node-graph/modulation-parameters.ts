import { knobsOf, scaleMapping } from "@avoid.quest/media/opendaw";
import type { KnobMapping, ParamScale } from "@avoid.quest/media/opendaw";

import type { EffectConfig } from "@/lib/audio/effects/types";

import { isEffectNodeType } from "./catalogue";
import { graphNodeSchema, isModulationNode, isStripSource } from "./schema";
import type { GraphEdge, GraphNode, NativeNodeType, NodeGraph } from "./schema";
import { analyseGraph } from "./validate";
import type { Connection } from "./validate";

export const controlDepth = (edge: GraphEdge): number =>
  edge.depth ?? (edge.targetHandle === "in:control:parameter" ? 0.25 : 1);

export type ModulationParameter = {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  scale?: ParamScale;
  /** The travel that openDAW's own modulators go along. */
  mapping?: KnobMapping;
};

export type NativeParamRange = ModulationParameter & {
  key: "frequency" | "Q" | "pan" | "gainDb" | "position";
};

/** Native knobs, MIDI and modulation use the same control mapping. */
export const NATIVE_PARAM_RANGES: Record<
  NativeNodeType,
  readonly NativeParamRange[]
> = {
  crossfade: [
    { key: "position", label: "Position", max: 1, min: 0, step: 0.01 },
  ],
  filter: [
    {
      key: "frequency",
      label: "Cutoff",
      max: 20_000,
      min: 20,
      scale: "log",
      step: 1,
    },
    { key: "Q", label: "Q", max: 30, min: 0.1, scale: "log", step: 0.01 },
  ],
  gain: [{ key: "gainDb", label: "Gain", max: 24, min: -40, step: 0.1 }],
  pan: [{ key: "pan", label: "Pan", max: 1, min: -1, step: 0.01 }],
};

/** Only numeric, in-place controls: structural switches cannot be modulated. */
export function modulationParameters(node: GraphNode): ModulationParameter[] {
  switch (node.type) {
    case "filter": {
      return NATIVE_PARAM_RANGES.filter.map((range) => ({
        ...range,
        label: range.key === "Q" ? "Resonance" : range.label,
      }));
    }
    case "crossfade":
    case "pan": {
      return [...NATIVE_PARAM_RANGES[node.type]];
    }
    case "gain": {
      // Gain has no schema floor: include a quieter authored value in its travel.
      return NATIVE_PARAM_RANGES.gain.map((range) => ({
        ...range,
        min: Math.min(range.min, node.data.gainDb),
      }));
    }
    default: {
      break;
    }
  }
  if (isStripSource(node)) {
    return [
      { key: "pan", label: "Pan", max: 1, min: -1, step: 0.01 },
      { key: "trimDb", label: "Trim", max: 12, min: -24, step: 0.1 },
    ];
  }
  if (!isEffectNodeType(node.type)) {
    return [];
  }
  const { effect } = node.data as { effect: EffectConfig };
  const values = effect as unknown as Record<string, unknown>;
  return knobsOf(effect.type)
    .filter(({ key }) => typeof values[key] === "number")
    .map(({ key, mapping, max, min, name, step }) => ({
      key,
      label: name,
      mapping,
      max,
      min,
      step,
    }));
}

export function modulatedValue(
  base: number,
  offset: number,
  range: ModulationParameter
): number {
  if (offset === 0) {
    return base;
  }
  const mapping =
    range.mapping ?? scaleMapping(range.min, range.max, range.scale);
  const value = Math.max(
    0,
    Math.min(1, mapping.x(mapping.clamp(base)) + offset)
  );
  const scaled = mapping.y(value);
  return Math.max(
    range.min,
    Math.min(range.max, Math.round(scaled / range.step) * range.step)
  );
}

/** Validate edits at the same boundary used by imports and palette defaults. */
export function setModulatorParams(
  graph: NodeGraph,
  id: string,
  patch: Record<string, unknown>
): NodeGraph {
  return {
    ...graph,
    nodes: graph.nodes.map((node) => {
      if (node.id !== id || !isModulationNode(node)) {
        return node;
      }
      const data: Record<string, unknown> = { ...node.data, ...patch };
      if (
        node.type === "multiEnvelope" &&
        Array.isArray(patch.points) &&
        patch.sustainPoint === undefined
      ) {
        data.sustainPoint = Math.min(
          node.data.sustainPoint,
          patch.points.length - 2
        );
      }
      const parsed = graphNodeSchema.safeParse({
        ...node,
        data,
      });
      return parsed.success ? parsed.data : node;
    }),
  };
}

/** Parameter cables are resolved only on authored commits. */
export function parameterCables(
  graph: Pick<NodeGraph, "nodes" | "edges">,
  analysis = analyseGraph(graph)
): GraphEdge[] {
  const { wired, issues } = analysis;
  const refusedEdges = new Set(
    issues.filter((issue) => issue.target === "edge").map((issue) => issue.id)
  );
  const refusedNodes = new Set(
    issues.filter((issue) => issue.target === "node").map((issue) => issue.id)
  );
  return wired
    .filter(
      ({ edge }) =>
        edge.targetHandle === "in:control:parameter" &&
        !refusedEdges.has(edge.id) &&
        !refusedNodes.has(edge.source) &&
        !refusedNodes.has(edge.target)
    )
    .map(({ edge }) => edge);
}

/** Cable identity includes the effective parameter, even when omitted. */
export function connectionKey(
  graph: Pick<NodeGraph, "nodes" | "edges">,
  connection: Connection
): string {
  const parts = [
    connection.source,
    connection.sourceHandle,
    connection.target,
    connection.targetHandle,
  ];
  if (connection.targetHandle === "in:control:parameter") {
    const target = graph.nodes.find((node) => node.id === connection.target);
    parts.push(
      connection.parameter ??
        (target ? modulationParameters(target)[0]?.key : "") ??
        ""
    );
  }
  return parts.join("\u0000");
}

export function connectionParameter(
  graph: Pick<NodeGraph, "nodes" | "edges">,
  connection: Connection
) {
  if (
    connection.parameter !== undefined ||
    connection.targetHandle !== "in:control:parameter"
  ) {
    return connection.parameter;
  }
  const target = graph.nodes.find((node) => node.id === connection.target);
  const ranges = target ? modulationParameters(target) : [];
  const used = new Set(graph.edges.map((edge) => connectionKey(graph, edge)));
  return (
    ranges.find(
      (range) =>
        !used.has(connectionKey(graph, { ...connection, parameter: range.key }))
    )?.key ?? ranges[0]?.key
  );
}
