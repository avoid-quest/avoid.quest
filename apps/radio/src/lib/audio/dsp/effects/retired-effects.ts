/**
 * Radio's own Limiter, Distortion and Pitch Shifter, read as the effects of
 * kit's openDAW catalog that took their place. Every way in from storage, backups and share links converts
 * here, so nothing past it knows the old types. The settings were matched on
 * recordings, to sound alike and never louder.
 */

import {
  createDefaultEffectConfig,
  MAX_EFFECT_TREE_DEPTH,
} from "@avoid.quest/media/opendaw";

import { SIDECHAIN_EFFECT_TYPES } from "./types.js";
import type { EffectConfig, EffectType } from "./types.js";

/**
 * Whether openDAW played the effects in this browser before `createPlayer`, as it never did in Safari.
 * This says how loud old sessions were where they were saved, and they are converted by it.
 */
export const openDawPlayed = (): boolean =>
  globalThis.crossOriginIsolated === true &&
  typeof AudioWorkletNode === "function";

type Stored = Record<string, unknown>;

export function isStored(value: unknown): value is Stored {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A stored number within its old control's range. */
function read(value: unknown, fallback: number, min: number, max: number) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback;
}

/**
 * Distortion drove the same arctangent curve and turned itself down by the
 * root of the drive; at 0 it let the sound through.
 */
function shapeByAmount(amount: number) {
  const driveDb = 20 * Math.log10(1 + 49 * (amount / 100) ** 2);
  return {
    deviceInputGain: driveDb,
    deviceOutputGain: -driveDb / 2,
    mix: amount > 0 ? 1 : 0,
  };
}

/** Pitch Shifter's knob was the factor itself; whole cents are what the new one shows. */
function semitonesByFactor(factor: number) {
  return { semitones: Math.round(1200 * Math.log2(factor)) / 100 };
}

/**
 * Oversampling played Distortion 15 to 22 samples late, which cancelled part
 * of a mix with the dry sound: by this much at most, in dB.
 */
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
    // At 0 it wasn't oversampled, so nothing was late.
    const cancelled = amount > 0 ? cancelledDb(stored) : 0;
    return {
      ...shapeByAmount(amount),
      // A Node patch folds cables into it, past the slider's 4.
      outputGain:
        read(stored.outputGain, 1, 0, Number.POSITIVE_INFINITY) *
        10 ** (-cancelled / 20),
      equation: "arctan",
      type: "waveshaper" as const,
    };
  },
  // Not a Maximizer: that raises what it limits, and with the gain taken back
  // its slow release still left music 5 dB below the old Limiter. The deeper
  // the threshold, the faster the attack, or sound after silence bursts
  // through; the makeup takes back what a ratio of 24:1, the most, lets by.
  limiter: (stored: Stored) => {
    const threshold = read(stored.threshold, 0, -60, 0);
    return {
      attack: Math.min(0.5, Math.max(0, (threshold + 54) / 80)),
      autoMakeup: false,
      automakeup: false,
      knee: 0,
      makeup: Math.min(0, Math.max(-0.6, (threshold + 14) / 20)),
      ratio: 24,
      release: 5,
      threshold,
      type: "compressor" as const,
    };
  },
  pitchShifter: (stored: Stored) => ({
    ...semitonesByFactor(read(stored.pitchFactor, 1, 0.25, 4)),
    type: "pitchShifter" as const,
  }),
};

function isRetiredType(type: unknown): type is keyof typeof CONVERSIONS {
  return typeof type === "string" && Object.hasOwn(CONVERSIONS, type);
}

/** Whether Radio's own engine still played it. The two Pitch Shifters share a name. */
function isRetired({ semitones, type }: Stored): boolean {
  return isRetiredType(type) && semitones === undefined;
}

/**
 * For `JSON.stringify`: writes a pitch the way the last release reads it, too.
 * What that release then saves is read back from there.
 */
export function withPitchFactor(_key: string, value: unknown): unknown {
  return isStored(value) &&
    value.type === "pitchShifter" &&
    typeof value.semitones === "number"
    ? { ...value, pitchFactor: 2 ** (value.semitones / 12) }
    : value;
}

interface RetiredParam {
  key: string;
  label: string;
  max: number;
  min: number;
  patch: (value: number) => Partial<EffectConfig>;
}

/**
 * Knobs that are gone, for the MIDI mappings saved on them, by the effect that
 * has them now. A Waveshaper's drive alone would get louder as Distortion's
 * Amount goes up. A Limiter's Threshold is the Compressor's, range and all.
 */
export const RETIRED_PARAMS: Partial<Record<EffectType, RetiredParam>> = {
  pitchShifter: {
    key: "pitchFactor",
    label: "Pitch Factor",
    max: 4,
    min: 0.25,
    patch: semitonesByFactor,
  },
  waveshaper: {
    key: "amount",
    label: "Amount",
    max: 100,
    min: 0,
    patch: shapeByAmount,
  },
};

/**
 * Radio's own engine panned branches by equal power, 3 dB down in the middle.
 * This gain and pan sound the same where the louder side stays as it is.
 */
export function fromEqualPower(stored: unknown) {
  const pan = read(stored, 0, -1, 1);
  const angle = ((1 - Math.abs(pan)) * Math.PI) / 4;
  return {
    gain: Math.cos(angle),
    pan: Math.sign(pan) * (1 - Math.tan(angle)),
  };
}

const HEARS_KEY: ReadonlySet<unknown> = new Set(SIDECHAIN_EFFECT_TYPES);

/** Radio's own engine took a key on any effect, though the others never heard it. openDAW refuses those. */
function withoutUnheardKey(stored: Stored): Stored {
  if (!("sidechain" in stored) || HEARS_KEY.has(stored.type)) {
    return stored;
  }
  const { sidechain: _, ...effect } = stored;
  return effect;
}

/**
 * A stored effect with every retired one in its tree converted. Deeper
 * nesting than the schema takes is left for it to refuse.
 *
 * `moves` says that Radio's own engine played it by equal power, and that the
 * branches of an FX Composite are to sound the same without.
 */
export function convertRetiredEffect(
  stored: unknown,
  moves = false,
  depth = 0
): unknown {
  if (!isStored(stored) || depth > MAX_EFFECT_TREE_DEPTH) {
    return stored;
  }
  if (
    isRetiredType(stored.type) &&
    (isRetired(stored) || "pitchFactor" in stored)
  ) {
    // None had a key input; a Compressor would listen to one.
    const { pitchFactor: _pitch, sidechain: _sidechain, ...kept } = stored;
    const converted = CONVERSIONS[stored.type](stored);
    return {
      ...createDefaultEffectConfig(converted.type, "", 0),
      ...kept,
      ...converted,
    };
  }
  const effect = withoutUnheardKey(stored);
  if (!Array.isArray(effect.chains)) {
    return effect;
  }
  const quieter = moves && effect.type === "fxComposite";
  return {
    ...effect,
    chains: effect.chains.map((chain: unknown) => {
      if (!(isStored(chain) && Array.isArray(chain.effects))) {
        return chain;
      }
      const effects = chain.effects.map((nested: unknown) =>
        convertRetiredEffect(nested, moves, depth + 1)
      );
      if (!(quieter && typeof chain.gain === "number")) {
        return { ...chain, effects };
      }
      const { gain, pan } = fromEqualPower(chain.pan);
      return { ...chain, effects, gain: chain.gain * gain, pan };
    }),
  };
}

/** Whether something enabled in a stored tree still played on Radio's own engine. */
function playsRetired(effects: readonly unknown[]): boolean {
  return effects.some(
    (effect) =>
      isStored(effect) &&
      effect.enabled === true &&
      (isRetired(effect) ||
        (Array.isArray(effect.chains) &&
          effect.chains.some(
            (chain: unknown) =>
              isStored(chain) &&
              Array.isArray(chain.effects) &&
              playsRetired(chain.effects)
          )))
  );
}

/** One chain of stored effects, converted. */
export function convertRetiredChain(effects: readonly unknown[]): unknown[] {
  // A retired effect alone kept it on Radio's own engine.
  const moves = openDawPlayed() && playsRetired(effects);
  return effects.map((effect) => convertRetiredEffect(effect, moves));
}

/** What control cables to a knob that is gone move now. */
const CABLE_PARAMETERS = new Map<unknown, string>([
  ["amount", "deviceInputGain"],
  ["pitchFactor", "semitones"],
]);

/**
 * A stored Node patch with its retired FX converted. `moved` names those that
 * played: openDAW takes their chains over from Radio's own engine, which
 * `openNodeGraph` settles when the patch is next played.
 */
export function convertRetiredNodes(graph: unknown): unknown {
  if (!(isStored(graph) && Array.isArray(graph.nodes))) {
    return graph;
  }
  const converted = new Set<unknown>();
  // One from an earlier release can still wait to be settled.
  const moved: unknown[] = Array.isArray(graph.moved) ? [...graph.moved] : [];
  const nodes = graph.nodes.map((node: unknown) => {
    if (!(
      isStored(node) &&
      isStored(node.data) &&
      isStored(node.data.effect)
    )) {
      return node;
    }
    const before = node.data.effect;
    const effect = convertRetiredEffect(before);
    const next = { ...node, data: { ...node.data, effect } };
    if (!(isRetired(before) && before.type === node.type && isStored(effect))) {
      return next;
    }
    converted.add(node.id);
    if (before.enabled === true) {
      moved.push(node.id);
    }
    return { ...next, type: effect.type };
  });
  return {
    ...graph,
    edges: Array.isArray(graph.edges)
      ? graph.edges.map((edge: unknown) =>
          isStored(edge) &&
          converted.has(edge.target) &&
          CABLE_PARAMETERS.has(edge.parameter)
            ? { ...edge, parameter: CABLE_PARAMETERS.get(edge.parameter) }
            : edge
        )
      : graph.edges,
    ...(moved.length > 0 ? { moved } : {}),
    nodes,
  };
}
