import {
  findEffectInTree,
  isCoupledParameter,
} from "@avoid.quest/media/opendaw";
import { dbToGain } from "@opendaw/lib-dsp";

import type { EffectConfig } from "@/lib/audio/effects/types";
import type { EngineParamTarget } from "@/lib/node-engine/param-target";

import { isEffectNodeType } from "./catalogue";
import type { EnginePlan } from "./compile";
import { crossfadeGain } from "./crossfade";
import { modulationParameters } from "./modulation-parameters";
import { isStripSource } from "./schema";
import type { GraphNode, NodeGraph } from "./schema";

/** How much of a signal is let through at a control's value. */
const SHARES: Partial<Record<ParamBinding["kind"], (value: number) => number>> =
  {
    a: (value) => crossfadeGain("a", value),
    b: (value) => crossfadeGain("b", value),
    dry: (value) => 1 - value,
    wet: (value) => value,
  };

export type ParamBinding = {
  target: EngineParamTarget;
  base: number;
  authored: number;
  kind: "gain" | "value" | "pan" | "wet" | "dry" | "a" | "b";
  coupled: boolean;
  factor?: number;
};

function parameterValue(node: GraphNode, key: string): number | undefined {
  let owner: object = node.data;
  if (isStripSource(node)) {
    owner = node.data.strip;
  } else if (isEffectNodeType(node.type)) {
    owner = (node.data as { effect: object }).effect;
  }
  const value: unknown = Reflect.get(owner, key);
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

/** Compiler provenance resolves folded Gains and fan-out without probe compiles. */
export function bindParam(
  graph: NodeGraph,
  nodeId: string,
  key: string,
  plan: EnginePlan
): ParamBinding[] {
  const node = graph.nodes.find((entry) => entry.id === nodeId);
  const authored = node && parameterValue(node, key);
  if (
    !node ||
    authored === undefined ||
    !modulationParameters(node).some((range) => range.key === key)
  ) {
    return [];
  }
  let own = [nodeId];
  if (isStripSource(node)) {
    own = [`${nodeId}:strip.${key}`];
  } else if (node.type === "crossfade") {
    own = [`${nodeId}:a`, `${nodeId}:b`];
  } else if (isEffectNodeType(node.type)) {
    own = [`${nodeId}:${key}`, ...(key === "dryWet" ? [`${nodeId}:dry`] : [])];
  }
  const bindings = plan.gains
    .filter(
      (entry) =>
        own.some((source) => entry.sources.includes(source)) &&
        (entry.target.kind !== "filter" || entry.target.field === key)
    )
    .map(({ target, value, factor, sources }): ParamBinding => {
      let kind: ParamBinding["kind"] = "value";
      if (key === "gainDb" || key === "trimDb") {
        kind = "gain";
      } else if (target.kind === "pan") {
        kind = "pan";
      } else if (node.type === "crossfade") {
        kind = sources.includes(`${nodeId}:a`) ? "a" : "b";
      } else if (target.kind === "send") {
        kind =
          sources.includes(`${nodeId}:dry`) && key === "dryWet" ? "dry" : "wet";
      }
      return {
        authored,
        base: value,
        coupled: "effectId" in target,
        factor,
        kind,
        target,
      };
    });
  if (bindings.length) {
    return bindings;
  }
  for (const lane of [...plan.lanes.values(), ...plan.units.values()]) {
    const effect = findEffectInTree(lane.effects, nodeId);
    if (effect) {
      const resolved = effectBinding(
        node,
        key,
        authored,
        effect,
        lane.id,
        plan
      );
      return resolved ? [resolved] : [];
    }
  }
  return [];
}

function effectBinding(
  node: GraphNode,
  key: string,
  authored: number,
  effect: EffectConfig,
  laneId: string,
  plan: EnginePlan
): ParamBinding | undefined {
  let field = key;
  let kind: ParamBinding["kind"] = "value";
  if (node.type === "filter") {
    kind = key === "Q" ? "gain" : "value";
    field = `${node.data.type === "lowpass" ? "lowPass" : "highPass"}.${key === "Q" ? "q" : "frequency"}`;
  }
  const target = {
    effectId: effect.id,
    field,
    kind: "effect" as const,
    laneId,
  };
  let base: unknown = Reflect.get(effect, field);
  if (typeof base !== "number") {
    return;
  }
  // A zero linear base stores its multiplier so the control can open again.
  if (authored === 0 && kind === "value") {
    base =
      field === "outputGain"
        ? (plan.gains.find(
            (entry) =>
              entry.target.kind === "effect" &&
              entry.target.effectId === effect.id &&
              entry.target.field === field
          )?.factor ?? 1)
        : 1;
  }
  return {
    authored,
    base: base as number,
    coupled:
      (node.type === "filter" && key === "Q") || isCoupledParameter(target),
    kind,
    target,
  };
}

/** How much more, or less, of the signal a share lets through at `value` than as authored. */
export function shareRatio(
  { authored, kind }: ParamBinding,
  value: number
): number | undefined {
  const share = SHARES[kind];
  return share && share(value) / (share(authored) || 1);
}

export function mapParamValue(binding: ParamBinding, value: number): number {
  const ratio = shareRatio(binding, value);
  if (ratio !== undefined) {
    return (binding.factor ?? binding.base) * ratio;
  }
  if (binding.kind === "gain") {
    return value === binding.authored
      ? binding.base
      : binding.base * dbToGain(value - binding.authored);
  }
  if (binding.kind === "pan") {
    return binding.base + value - binding.authored;
  }
  if (binding.base === binding.authored) {
    return value;
  }
  return (
    value *
    (binding.authored === 0 ? binding.base : binding.base / binding.authored)
  );
}
