/**
 * Opens a patch whose FX moved from Radio's own engine to openDAW with their
 * Limiter or Distortion. The own engine never applied modulation, and it
 * played the branches of a Split, or of any fan-out that meets again, by
 * equal power. Which FX share a chain only the compiler knows, so Node mode
 * settles both here, once, and not the storage every page reads.
 */

import { visitEffectTree } from "@avoid.quest/media/opendaw";

import { openDawPlays } from "@/lib/audio/dsp/effects/effects-fallback";
import { equalPower } from "@/lib/audio/dsp/effects/retired-effects";

import { branchBasePan, branchCables, isSplitNode } from "./branches";
import { compile } from "./compile";
import { modulationParameters } from "./modulation-parameters";
import { bindParam } from "./param-binding";
import { isRadioSourceNode, migrateNodeGraph } from "./schema";
import type {
  GraphEdge,
  GraphNode,
  NodeGraph,
  NodeGraphMigration,
} from "./schema";

/** An empty Station or a File to pick again has no lane, yet its FX moved too. */
function withSource(node: GraphNode): GraphNode {
  if (isRadioSourceNode(node)) {
    const radio = { name: node.id, streamUrl: "https://radio.invalid" };
    return { ...node, data: { ...node.data, radio } } as GraphNode;
  }
  return node.type === "deviceIn"
    ? { ...node, data: { ...node.data, deviceId: node.id } }
    : node;
}

function settle({ moved, ...graph }: NodeGraph): NodeGraph {
  const filled = { ...graph, nodes: graph.nodes.map(withSource) };
  const plan = compile(filled, { crossOriginIsolated: true });
  const chains = [...plan.lanes.values(), ...plan.units.values()].filter(
    ({ backend, nodes }) =>
      backend === "official" && nodes.some((id) => moved?.includes(id))
  );
  const fx = new Set(chains.flatMap(({ nodes }) => nodes));
  const splits = new Set<string>();
  for (const { effects } of chains) {
    visitEffectTree(effects, ({ id, type }) => {
      if (type === "fxComposite") {
        splits.add(id);
      }
    });
  }
  const byId = new Map(filled.nodes.map((node) => [node.id, node]));

  /** Whether a control cable would only now move something. Pans and Filters always obeyed. */
  const isDormant = ({ parameter, target }: GraphEdge): boolean => {
    const node = byId.get(target);
    if (!(node && fx.has(target))) {
      return false;
    }
    const key = parameter ?? modulationParameters(node)[0]?.key ?? "";
    return bindParam(filled, target, key, plan).every(
      (binding) => "effectId" in binding.target
    );
  };

  /** What the own engine left of a cable's level: its branch ends in it. */
  const kept = ({ id, pan = 0, source, sourceHandle }: GraphEdge): number => {
    if (splits.has(`${source}:fan-out`)) {
      return equalPower(0);
    }
    const split = byId.get(source);
    const cables = splits.has(source) ? branchCables(graph, source) : [];
    if (!(isSplitNode(split) && cables.some((cable) => cable.id === id))) {
      return 1;
    }
    const base = branchBasePan(split, sourceHandle);
    // Several cables on one port are a fan-out of their own inside it.
    return cables.filter((cable) => cable.sourceHandle === sourceHandle)
      .length > 1
      ? equalPower(base) * equalPower(pan)
      : equalPower(base + pan);
  };
  return {
    ...graph,
    edges: graph.edges.map((edge) => {
      if (edge.targetHandle === "in:control:parameter") {
        return isDormant(edge) ? { ...edge, muted: true } : edge;
      }
      return edge.targetHandle.startsWith("in:audio:")
        ? { ...edge, gain: edge.gain * kept(edge) }
        : edge;
    }),
  };
}

/** `migrateNodeGraph` for a patch about to play. */
export function openNodeGraph(raw: unknown): NodeGraphMigration {
  const migration = migrateNodeGraph(raw);
  return migration.status === "ok" && migration.graph.moved && openDawPlays()
    ? { graph: settle(migration.graph), status: "ok" }
    : migration;
}
