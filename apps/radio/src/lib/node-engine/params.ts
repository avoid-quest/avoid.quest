import {
  findEffectInTree,
  isEffectContainer,
  isOfficialOpenDawEffect,
  knobsOf,
} from "@avoid.quest/media/opendaw";

import type { EffectConfig } from "@/lib/audio/effects/types";
import type { LanePlan } from "@/lib/node-graph/compile";
import { FILTER_PARAM_BOUNDS } from "@/lib/node-graph/schema";

import type { EngineParamTarget } from "./param-target";

type EffectTarget = Extract<EngineParamTarget, { kind: "effect" | "chain" }>;
type StripTarget = Extract<EngineParamTarget, { kind: "pan" | "filter" }>;
type LaneParamTarget = Exclude<EngineParamTarget, { kind: "send" }>;
const PARAM_BOUNDS = {
  gain: { max: Number.POSITIVE_INFINITY, min: 0 },
  pan: { max: 1, min: -1 },
  ...FILTER_PARAM_BOUNDS,
};

/** Why a target whose owner isn't running can't be moved. */
export const NOT_RUNNING = "Nothing plays through it yet";

function effectParamOwner(config: EffectConfig, target: EffectTarget) {
  if (target.kind === "effect") {
    return config;
  }
  return isEffectContainer(config)
    ? config.chains.find((chain) => chain.id === target.chainId)
    : undefined;
}

/** Where a parameter has its value: a lane's plan, or a graph unit's, which has no strip. */
type AuthoredPlan = Pick<LanePlan, "effects"> &
  Partial<Pick<LanePlan, "pan" | "filter">>;

function stripParam(plan: AuthoredPlan | null, target: StripTarget) {
  const field = target.kind === "pan" ? "pan" : target.field;
  const value =
    target.kind === "pan" ? plan?.pan : plan?.filter?.[target.field];
  return value === undefined
    ? undefined
    : { bounds: PARAM_BOUNDS[field], effect: undefined, value };
}

function effectParam(plan: AuthoredPlan | null, target: EffectTarget) {
  const config = findEffectInTree(plan?.effects ?? [], target.effectId);
  if (
    !(config && isOfficialOpenDawEffect(config)) ||
    target.field === "order" ||
    config.type === "Werkstatt"
  ) {
    return;
  }
  const value: unknown =
    Reflect.get(effectParamOwner(config, target) ?? {}, target.field) ??
    (target.field === "signalGain" ? 1 : undefined);
  const effectBounds = ["signalGain", "outputGain"].includes(target.field)
    ? { max: Number.POSITIVE_INFINITY, min: 0 }
    : knobsOf(config.type).find((param) => param.key === target.field);
  const bounds =
    target.kind === "chain" ? PARAM_BOUNDS[target.field] : effectBounds;
  return typeof value === "number" && bounds
    ? { bounds, effect: config, value }
    : undefined;
}

/** What the patch says of a parameter, and how far it goes. */
export function authoredParam(
  plan: AuthoredPlan | null,
  target: LaneParamTarget
) {
  return target.kind === "pan" || target.kind === "filter"
    ? stripParam(plan, target)
    : effectParam(plan, target);
}
