import type { EffectWriteResult } from "@avoid.quest/media/opendaw";
import {
  findEffectInTree,
  isEffectContainer,
  isOfficialOpenDawEffect,
} from "@avoid.quest/media/opendaw";

import { describeFallback } from "@/lib/audio/dsp/effects/effects-fallback";
import { getEffectMidiParamDefs } from "@/lib/audio/dsp/effects/schema";
import type { EffectConfig } from "@/lib/audio/dsp/effects/types";
import { isCoupledParameter } from "@/lib/audio/dsp/routing/effect-tree";
import type { AudioManager } from "@/lib/audio/manager/audio-manager";
import type { LanePlan } from "@/lib/node-graph/compile";
import { FILTER_PARAM_BOUNDS } from "@/lib/node-graph/schema";

import { laneBackendBadge } from "./effects-slot";
import { clampParam, paramKey } from "./param-target";
import type { EngineParamTarget } from "./param-target";

type EffectTarget = Extract<EngineParamTarget, { kind: "effect" | "chain" }>;
type LaneParamTarget = Exclude<EngineParamTarget, { kind: "send" }>;
type Overlay = { target: LaneParamTarget; value: number };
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

/**
 * What an effects owner's parameters read their authored values from: a
 * lane's plan, or a graph unit's, which has no strip.
 */
type AuthoredPlan = Pick<LanePlan, "effects"> &
  Partial<Pick<LanePlan, "pan" | "filter">>;
type ParamPlan = AuthoredPlan & Pick<LanePlan, "backend" | "fallback">;

type ParamHost = {
  /** The owner's effects id: a lane's sound, or a unit's insert. */
  soundId: string;
  plan: () => ParamPlan | null;
  active: () => boolean;
  audio: Pick<
    AudioManager,
    "getStripNodes" | "getEffectsRuntimeOutcome" | "hasEffectModulationField"
  >;
  nodes?: () => { pan?: StereoPannerNode; filter?: BiquadFilterNode } | null;
  effects: Pick<AudioManager, "setEffectFields">;
};

/** What the patch says of a parameter, and how far it goes. */
export function authoredParam(
  plan: AuthoredPlan | null,
  target: LaneParamTarget
) {
  if (target.kind === "pan" || target.kind === "filter") {
    const field = target.kind === "pan" ? "pan" : target.field;
    const value =
      target.kind === "pan" ? plan?.pan : plan?.filter?.[target.field];
    return value === undefined
      ? undefined
      : { bounds: PARAM_BOUNDS[field], effect: undefined, value };
  }
  const config = findEffectInTree(plan?.effects ?? [], target.effectId);
  if (
    !(config && isOfficialOpenDawEffect(config)) ||
    target.field === "order" ||
    config.type === "werkstatt"
  ) {
    return;
  }
  const value =
    Reflect.get(effectParamOwner(config, target) ?? {}, target.field) ??
    (target.field === "signalGain" ? 1 : undefined);
  const effectBounds = ["signalGain", "outputGain"].includes(target.field)
    ? { max: Number.POSITIVE_INFINITY, min: 0 }
    : getEffectMidiParamDefs(config.type).find(
        (param) => param.key === target.field
      );
  const bounds =
    target.kind === "chain" ? PARAM_BOUNDS[target.field] : effectBounds;
  return typeof value === "number" && bounds
    ? { bounds, effect: config, value }
    : undefined;
}

/**
 * Scalar overlays belong to one effects owner, a lane's sound or a graph
 * unit; baselines always come from its latest plan.
 */
export function createParameters(host: ParamHost) {
  let transient = new Map<string, Overlay>();

  /**
   * Why `target` can't be moved now, or null while it can: what delivers
   * modulation and what the canvas says about a cable both read this. Its
   * owner isn't running, openDAW has no field for it there, or it's an
   * effect whose owner runs on the compatibility engine as its badge says
   * or plays dry. Strip, Filter/Pan and sends are Web Audio's on any engine.
   */
  function unavailable(target: EngineParamTarget): string | null {
    const plan = host.plan();
    if (!(host.active() && plan)) {
      return NOT_RUNNING;
    }
    if ("effectId" in target) {
      const outcome = host.audio.getEffectsRuntimeOutcome(host.soundId);
      const badge = laneBackendBadge(plan, outcome);
      if (badge?.kind === "compat") {
        return `Modulation needs openDAW, but this runs on the compatibility engine${badge.cause ? ` because ${describeFallback(badge.cause)}` : ""}`;
      }
      if (outcome.status === "failed") {
        return "The effects engine couldn't start, so this effect plays dry";
      }
    }
    return target.kind === "send" || resolves(target)
      ? null
      : "openDAW has no control for this here";
  }

  function resolves(target: LaneParamTarget): boolean {
    const authored = authoredParam(host.plan(), target);
    return Boolean(
      authored &&
      (!authored.effect ||
        isCoupledParameter(authored.effect, target as EffectTarget) ||
        host.audio.hasEffectModulationField(
          host.soundId,
          target as EffectTarget
        ))
    );
  }

  function set(target: LaneParamTarget, requested?: number): EffectWriteResult {
    const authored = authoredParam(host.plan(), target);
    const supported = unavailable(target) === null;
    if (requested !== undefined && !(authored && supported)) {
      return "unavailable";
    }
    let value = authored?.value;
    const key = paramKey(target);
    const previous = transient;
    transient = new Map(previous);
    transient.delete(key);
    if (requested !== undefined) {
      const { min, max } = authored?.bounds ?? {};
      value = clampParam(requested, min, max);
      transient.set(key, { target, value });
    }
    let result: EffectWriteResult | undefined;
    try {
      result =
        authored !== undefined &&
        host.active() &&
        (supported || !("effectId" in target))
          ? write(target, value ?? authored.value, authored.effect)
          : "applied";
      return result;
    } finally {
      if (result !== "applied") {
        transient = previous;
      }
    }
  }

  function clear(target?: LaneParamTarget): void {
    const targets = target
      ? [target]
      : [...transient.values()].map((entry) => entry.target);
    for (const current of targets) {
      if (transient.has(paramKey(current))) {
        set(current);
      }
    }
  }

  function write(
    target: LaneParamTarget,
    value: number,
    effect?: EffectConfig
  ): EffectWriteResult {
    if ("effectId" in target) {
      return effect ? writeEffect(effect) : "unavailable";
    }
    const nodes = host.nodes
      ? host.nodes()
      : host.audio.getStripNodes(host.soundId);
    if (nodes) {
      const param =
        target.kind === "pan" ? nodes.pan?.pan : nodes.filter?.[target.field];
      const context = (nodes.pan ?? nodes.filter)?.context;
      if (context) {
        param?.setTargetAtTime(value, context.currentTime, 0.01);
      }
    }
    return "applied";
  }

  function writeEffect(authored: EffectConfig): EffectWriteResult {
    const { audio, effects, soundId } = host;
    const config = { ...authored };
    if (isEffectContainer(config)) {
      config.chains = config.chains.map((chain) => ({ ...chain }));
    }
    for (const { target, value } of transient.values()) {
      if ("effectId" in target && target.effectId === authored.id) {
        Object.assign(effectParamOwner(config, target) ?? {}, {
          [target.field]: value,
        });
      }
    }
    const { backend } = audio.getEffectsRuntimeOutcome(soundId);
    const result =
      backend === "official"
        ? effects.setEffectFields(soundId, authored.id, config, true)
        : "applied";
    return result === "unavailable" ? "applied" : result;
  }

  function reapply(scope?: "strip" | { effectId: string }): void {
    const effects = new Map<string, EffectConfig>();
    const overlays = [...transient.values()].filter(({ target }) =>
      scope === "strip"
        ? !("effectId" in target)
        : !scope || ("effectId" in target && target.effectId === scope.effectId)
    );
    for (const { target, value } of overlays) {
      const authored = authoredParam(host.plan(), target);
      if (!(unavailable(target) === null && authored)) {
        clear(target);
      } else if (authored.effect) {
        effects.set(authored.effect.id, authored.effect);
      } else {
        write(target, value);
      }
    }
    for (const config of effects.values()) {
      try {
        writeEffect(config);
      } catch (error) {
        console.warn(
          "[NodePlayback] Could not replay effect overlays",
          config.id,
          error
        );
      }
    }
  }

  return { clear, reapply, retire: clear, set, unavailable };
}

export type OwnerParameters = ReturnType<typeof createParameters>;
