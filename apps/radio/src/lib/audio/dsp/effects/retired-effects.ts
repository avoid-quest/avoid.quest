/**
 * Radio's own Limiter and Distortion, read as the openDAW effects that took
 * their place. Every way in from storage, backups and share links converts
 * here, so nothing past it knows the old types. The settings were matched on
 * recordings, to sound alike and never louder.
 */

import {
  createDefaultEffectConfig,
  isOpenDawSupported,
  MAX_EFFECT_TREE_DEPTH,
} from "@avoid.quest/media/opendaw";

import { isRadioEffectType } from "./types.js";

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
};

function isRetired(type: unknown): type is keyof typeof CONVERSIONS {
  return typeof type === "string" && Object.hasOwn(CONVERSIONS, type);
}

/**
 * Distortion's Amount, for the MIDI mappings saved on it: a Waveshaper's drive
 * alone would get louder as the knob goes up. A Limiter's Threshold is the
 * Compressor's, range and all.
 */
export const RETIRED_AMOUNT = {
  key: "amount",
  label: "Amount",
  max: 100,
  min: 0,
  patch: shapeByAmount,
};

/** What equal power leaves of the louder side: 3 dB less in the middle. */
export function equalPower(pan: unknown): number {
  return Math.cos(((1 - Math.abs(read(pan, 0, -1, 1))) * Math.PI) / 4);
}

/**
 * A stored effect with every retired one in its tree converted. Deeper
 * nesting than the schema takes is left for it to refuse.
 *
 * `moves` says that openDAW takes over from Radio's own engine, which pans an
 * FX Composite's branches by equal power: they are turned down to match.
 */
export function convertRetiredEffect(
  stored: unknown,
  moves = false,
  depth = 0
): unknown {
  if (!isStored(stored) || depth > MAX_EFFECT_TREE_DEPTH) {
    return stored;
  }
  if (isRetired(stored.type)) {
    // The old two had no key input; a Compressor would listen to one.
    const { sidechain: _sidechain, ...kept } = stored;
    const converted = CONVERSIONS[stored.type](stored);
    return {
      ...createDefaultEffectConfig(converted.type, "", 0),
      ...kept,
      ...converted,
    };
  }
  if (!Array.isArray(stored.chains)) {
    return stored;
  }
  const quieter = moves && stored.type === "fxComposite";
  return {
    ...stored,
    chains: stored.chains.map((chain: unknown) =>
      isStored(chain) && Array.isArray(chain.effects)
        ? {
            ...chain,
            effects: chain.effects.map((effect: unknown) =>
              convertRetiredEffect(effect, moves, depth + 1)
            ),
            gain:
              quieter && typeof chain.gain === "number"
                ? chain.gain * equalPower(chain.pan)
                : chain.gain,
          }
        : chain
    ),
  };
}

/** Whether something enabled in a stored tree is of a type `matches` takes. */
function plays(
  effects: readonly unknown[],
  matches: (type: unknown) => boolean
): boolean {
  return effects.some(
    (effect) =>
      isStored(effect) &&
      effect.enabled === true &&
      (matches(effect.type) ||
        (Array.isArray(effect.chains) &&
          effect.chains.some(
            (chain: unknown) =>
              isStored(chain) &&
              Array.isArray(chain.effects) &&
              plays(chain.effects, matches)
          )))
  );
}

/** One chain of stored effects, converted. */
export function convertRetiredChain(effects: readonly unknown[]): unknown[] {
  // A retired effect alone kept it on Radio's own engine.
  const moves =
    isOpenDawSupported() &&
    plays(effects, isRetired) &&
    !plays(effects, isRadioEffectType);
  return effects.map((effect) => convertRetiredEffect(effect, moves));
}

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
  const moved: unknown[] = [];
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
    if (!(
      isRetired(node.type) &&
      before.type === node.type &&
      isStored(effect)
    )) {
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
          edge.parameter === RETIRED_AMOUNT.key
            ? { ...edge, parameter: "deviceInputGain" }
            : edge
        )
      : graph.edges,
    ...(moved.length > 0 ? { moved } : {}),
    nodes,
  };
}
