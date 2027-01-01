import {
  describeEffect,
  effect,
  isOpenDawEffectType,
  MAX_EFFECT_TREE_DEPTH,
} from "@avoid.quest/media/opendaw";

import { isStored, newKnob, sharedOf, withNewNames } from "./old-names.js";
import type { Stored } from "./old-names.js";
import type { EffectConfig, EffectType } from "./types.js";

export const openDawPlayed = (): boolean =>
  globalThis.crossOriginIsolated === true &&
  typeof AudioWorkletNode === "function";

function read(value: unknown, fallback: number, min: number, max: number) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback;
}

function shapeByAmount(amount: number) {
  const driveDb = 20 * Math.log10(1 + 49 * (amount / 100) ** 2);
  return {
    "device.inputGain": driveDb,
    "device.outputGain": -driveDb / 2,
    mix: amount > 0 ? 1 : 0,
  };
}

function semitonesByFactor(factor: number) {
  return { semitones: Math.round(1200 * Math.log2(factor)) / 100 };
}

const CANCELLED_DB = new Map<unknown, number>([
  ["2x", 1.7],
  ["4x", 3.5],
]);

function cancelledDb({ dryWet, oversample }: Stored): number {
  const most = CANCELLED_DB.get(oversample) ?? 0;
  return most * (1 - (2 * read(dryWet, 1, 0, 1) - 1) ** 4);
}

const CONVERSIONS = {
  distortion: (stored: Stored) => {
    const amount = read(stored.amount, 50, 0, 100);
    const cancelled = amount > 0 ? cancelledDb(stored) : 0;
    return {
      ...shapeByAmount(amount),
      outputGain:
        read(stored.outputGain, 1, 0, Number.POSITIVE_INFINITY) *
        10 ** (-cancelled / 20),
      equation: "arctan",
      type: "Waveshaper" as const,
    };
  },
  limiter: (stored: Stored) => {
    const threshold = read(stored.threshold, 0, -60, 0);
    return {
      attack: Math.min(0.5, Math.max(0, (threshold + 54) / 80)),
      automakeup: false,
      knee: 0,
      makeup: Math.min(0, Math.max(-0.6, (threshold + 14) / 20)),
      ratio: 24,
      release: 5,
      threshold,
      type: "Compressor" as const,
    };
  },
  pitchShifter: (stored: Stored) => ({
    ...semitonesByFactor(read(stored.pitchFactor, 1, 0.25, 4)),
    type: "PitchShifter" as const,
  }),
};

function isRetiredType(type: unknown): type is keyof typeof CONVERSIONS {
  return typeof type === "string" && Object.hasOwn(CONVERSIONS, type);
}

function isRetired({ semitones, type }: Stored): boolean {
  return isRetiredType(type) && semitones === undefined;
}

function convertRetired(stored: Stored): Stored {
  if (!isRetiredType(stored.type)) {
    return stored;
  }
  const converted = CONVERSIONS[stored.type](stored);
  const { sidechain: _, ...shared } = sharedOf(stored);
  return { ...effect(converted.type, ""), ...shared, ...converted };
}

interface RetiredParam {
  key: string;
  label: string;
  max: number;
  min: number;
  patch: (value: number) => Partial<EffectConfig>;
}

export const RETIRED_PARAMS: Partial<Record<EffectType, RetiredParam>> = {
  PitchShifter: {
    key: "pitchFactor",
    label: "Pitch Factor",
    max: 4,
    min: 0.25,
    patch: semitonesByFactor,
  },
  Waveshaper: {
    key: "amount",
    label: "Amount",
    max: 100,
    min: 0,
    patch: shapeByAmount,
  },
};

export function fromEqualPower(stored: unknown) {
  const pan = read(stored, 0, -1, 1);
  const angle = ((1 - Math.abs(pan)) * Math.PI) / 4;
  return {
    gain: Math.cos(angle),
    pan: Math.sign(pan) * (1 - Math.tan(angle)),
  };
}

function withoutUnheardKey(stored: Stored): Stored {
  const { sidechain, ...rest } = stored;
  const hearsIt =
    isOpenDawEffectType(stored.type) && describeEffect(stored.type).sidechain;
  return sidechain === undefined || hearsIt ? stored : rest;
}

export function convertRetiredEffect(
  stored: unknown,
  moves = false,
  depth = 0
): unknown {
  if (!isStored(stored) || depth > MAX_EFFECT_TREE_DEPTH) {
    return stored;
  }
  const converted = isRetired(stored)
    ? convertRetired(stored)
    : withoutUnheardKey(withNewNames(stored));
  if (!Array.isArray(converted.chains)) {
    return converted;
  }
  const quieter = moves && converted.type === "AudioEffectComposite";
  return {
    ...converted,
    chains: converted.chains.map((chain: unknown) => {
      if (!(isStored(chain) && Array.isArray(chain.effects))) {
        return chain;
      }
      const effects = chain.effects.map((each: unknown) =>
        convertRetiredEffect(each, moves, depth + 1)
      );
      if (!(quieter && typeof chain.gain === "number")) {
        return { ...chain, effects };
      }
      const { gain, pan } = fromEqualPower(chain.pan);
      return { ...chain, effects, gain: chain.gain * gain, pan };
    }),
  };
}

function playsRetired(effects: readonly unknown[]): boolean {
  return effects.some(
    (each) =>
      isStored(each) &&
      each.enabled === true &&
      (isRetired(each) ||
        (Array.isArray(each.chains) &&
          each.chains.some(
            (chain: unknown) =>
              isStored(chain) &&
              Array.isArray(chain.effects) &&
              playsRetired(chain.effects)
          )))
  );
}

export function convertRetiredChain(effects: readonly unknown[]): unknown[] {
  const moves = openDawPlayed() && playsRetired(effects);
  return effects.map((each) => convertRetiredEffect(each, moves));
}

const CABLE_PARAMETERS = new Map<unknown, string>([
  ["amount", "device.inputGain"],
  ["pitchFactor", "semitones"],
]);

export function convertRetiredNodes(graph: unknown): unknown {
  if (!(isStored(graph) && Array.isArray(graph.nodes))) {
    return graph;
  }
  const knobs = new Map<unknown, (knob: unknown) => unknown>();
  const waiting: readonly unknown[] = Array.isArray(graph.moved)
    ? graph.moved
    : [];
  const moved = [...waiting];
  const nodes = graph.nodes.map((node: unknown) => {
    if (!(
      isStored(node) &&
      isStored(node.data) &&
      isStored(node.data.effect)
    )) {
      return node;
    }
    const before = node.data.effect;
    const after = convertRetiredEffect(before);
    const next = { ...node, data: { ...node.data, effect: after } };
    if (!(before.type === node.type && isStored(after))) {
      return next;
    }
    const { type } = after;
    if (isRetired(before)) {
      knobs.set(node.id, (knob) => CABLE_PARAMETERS.get(knob) ?? knob);
      if (before.enabled === true) {
        moved.push(node.id);
      }
    } else if (type !== before.type) {
      knobs.set(node.id, (knob) => newKnob(type, knob));
    }
    return { ...next, type };
  });
  return {
    ...graph,
    edges: Array.isArray(graph.edges)
      ? graph.edges.map((edge: unknown) => {
          const rename = isStored(edge) && knobs.get(edge.target);
          return rename && isStored(edge) && edge.parameter !== undefined
            ? { ...edge, parameter: rename(edge.parameter) }
            : edge;
        })
      : graph.edges,
    ...(moved.length > 0 ? { moved } : {}),
    nodes,
    ...(graph.version === 2 ? { version: 3 } : {}),
  };
}
