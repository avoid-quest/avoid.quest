/**
 * Opens a patch that Radio's own engine played, so that it sounds as it did.
 * That engine never applied modulation, which matters to FX that moved to
 * openDAW with their Limiter or Distortion. And until it balanced them as
 * openDAW does, it played the branches of a Split, or of any fan-out that
 * meets again, by equal power. Which FX share a chain only the compiler
 * knows, so Node mode settles both here, once, and not the storage every
 * page reads.
 */

import { visitEffectTree } from "@avoid.quest/media/opendaw";

import { openDawPlays } from "@/lib/audio/dsp/effects/effects-fallback";
import { fromEqualPower } from "@/lib/audio/dsp/effects/retired-effects";

import { branchBasePan, branchIndex, isSplitNode } from "./branches";
import { compile } from "./compile";
import { modulationParameters } from "./modulation-parameters";
import { bindParam } from "./param-binding";
import { clampPan, defaultChainGain, effectOf } from "./regions";
import { isRadioSourceNode, MAX_EDGE_GAIN, migrateNodeGraph } from "./schema";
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

function settle({ equalPower, moved, ...graph }: NodeGraph): NodeGraph {
  const filled = { ...graph, nodes: graph.nodes.map(withSource) };
  const plan = compile(filled, { crossOriginIsolated: openDawPlays() });
  const byId = new Map(filled.nodes.map((node) => [node.id, node]));
  const fx = new Set<string>();
  const splits = new Set<string>();
  /** Cables that play as one of several out of the same port. */
  const fanned = new Set<string>();
  for (const chain of [...plan.lanes.values(), ...plan.units.values()]) {
    const hasMoved = chain.nodes.some((id) => moved?.includes(id));
    if (hasMoved) {
      for (const id of chain.nodes) {
        fx.add(id);
      }
    }
    // With all its FX off, a chain has no backend: this browser's would play it.
    const isOwn = chain.backend === "compat" || !openDawPlays();
    if (hasMoved || (equalPower && isOwn)) {
      visitEffectTree(chain.effects, (effect) => {
        if (effect.type !== "fxComposite") {
          return;
        }
        splits.add(effect.id);
        // A fan-out names each of its chains after the cable in it.
        for (const { id } of effect.chains) {
          fanned.add(id.slice(effect.id.length + 1));
        }
      });
    }
  }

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

  /** The cable as loud as the own engine left it: its branch ends in it. */
  const kept = (edge: GraphEdge): GraphEdge => {
    const { gain, id, pan = 0, source, sourceHandle } = edge;
    if (splits.has(`${source}:fan-out`)) {
      return { ...edge, gain: gain * fromEqualPower(0).gain };
    }
    const split = byId.get(source);
    if (!(isSplitNode(split) && splits.has(source))) {
      return edge;
    }
    const base = branchBasePan(split, sourceHandle);
    // Several cables on one port are a fan-out of their own inside it.
    const isNested = fanned.has(id);
    const own = fromEqualPower(isNested ? pan : base + pan);
    return {
      ...edge,
      gain: gain * own.gain * (isNested ? fromEqualPower(base).gain : 1),
      // Past 1, Radio would refuse to save the patch.
      pan: isNested ? own.pan : clampPan(own.pan - base),
    };
  };
  /**
   * A Split's third branch has no chain, only its cable: it was at kit's
   * default, 0.707 until a new chain got 0.5. The cable takes the rest.
   */
  const onOldDefault = (edge: GraphEdge): GraphEdge => {
    const split = effectOf(byId.get(edge.source));
    return equalPower &&
      split?.type === "fxComposite" &&
      branchIndex(edge.sourceHandle) > split.chains.length
      ? {
          ...edge,
          gain: Math.min(
            MAX_EDGE_GAIN,
            (edge.gain * Math.SQRT1_2) / defaultChainGain(split.type)
          ),
        }
      : edge;
  };
  return {
    ...graph,
    edges: graph.edges.map((edge) => {
      if (edge.targetHandle === "in:control:parameter") {
        return isDormant(edge) ? { ...edge, muted: true } : edge;
      }
      return onOldDefault(
        edge.targetHandle.startsWith("in:audio:") ? kept(edge) : edge
      );
    }),
  };
}

/** `migrateNodeGraph` for a patch about to play. */
export function openNodeGraph(raw: unknown): NodeGraphMigration {
  const migration = migrateNodeGraph(raw);
  return migration.status === "ok" &&
    (migration.graph.moved || migration.graph.equalPower)
    ? { graph: settle(migration.graph), status: "ok" }
    : migration;
}
