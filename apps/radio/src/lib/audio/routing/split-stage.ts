import type { ContainerEffectConfig } from "@avoid.quest/media/opendaw";
import { BiquadCoeff } from "@opendaw/lib-dsp";

import { delay } from "@/lib/delay";

import type { FrequencySplitConfig } from "../effects/types.js";
import { safeDisconnect, safeDisconnectFrom } from "../utils.js";
import { LANE_DUCK_MS, rampGain, settleGain } from "./ramps.js";

export type SplitEffect = ContainerEffectConfig;

export type SplitStageConfig = {
  effect: SplitEffect;
  cabled: readonly number[];
};

export type SplitStage = {
  readonly input: AudioNode;
  port: (position: number) => AudioNode | null;
  relayouts: (effect: SplitEffect) => boolean;
  update: (config: SplitStageConfig) => void;
  dispose: () => void;
};

type Wiring = { entry: GainNode; between: AudioNode[] };

const BUTTERWORTH_Q = Math.SQRT1_2;

function shapeOf({ effect, cabled }: SplitStageConfig): string {
  return JSON.stringify([
    effect.type,
    cabled.toSorted((left, right) => left - right),
    effect.type === "FrequencySplit" ? effect.crossoverFrequencies : null,
  ]);
}

function portCapacity(effect: SplitEffect): number {
  switch (effect.type) {
    case "MidSideComposite":
    case "StereoComposite": {
      return 2;
    }
    case "FrequencySplit": {
      return effect.crossoverFrequencies.length + 1;
    }
    default: {
      return Number.POSITIVE_INFINITY;
    }
  }
}

function layoutOf(effect: SplitEffect): string {
  return `${effect.type}:${portCapacity(effect)}`;
}

function trimOf(effect: SplitEffect): number {
  return effect.enabled ? (effect.signalGain ?? 1) : 1;
}

function lowpass(context: BaseAudioContext, frequency: number): IIRFilterNode {
  const coefficients = new BiquadCoeff().setLowpassParams(
    frequency / context.sampleRate,
    BUTTERWORTH_Q
  );
  return context.createIIRFilter(
    [coefficients.b0, coefficients.b1, coefficients.b2],
    [1, coefficients.a1, coefficients.a2]
  );
}

export function createSplitStage(
  context: BaseAudioContext,
  initial: SplitStageConfig
): SplitStage {
  const input = context.createGain();
  input.gain.value = trimOf(initial.effect);
  const ports = new Map<number, GainNode>();
  let wiring: Wiring | null = null;
  let shape = "";
  let layout = "";

  const portFor = (position: number): GainNode => {
    const known = ports.get(position) ?? context.createGain();
    ports.set(position, known);
    return known;
  };

  const unwire = (old: Wiring) => {
    safeDisconnectFrom(input, old.entry, "SplitStage.rebuild");
    for (const node of [old.entry, ...old.between]) {
      safeDisconnect(node, "SplitStage.rebuild");
    }
  };

  const wireStereo = (
    entry: AudioNode,
    between: AudioNode[],
    cabled: readonly number[]
  ) => {
    const splitter = context.createChannelSplitter(2);
    entry.connect(splitter);
    between.push(splitter);
    for (const position of cabled) {
      const side = context.createChannelMerger(2);
      splitter.connect(side, position, position);
      side.connect(portFor(position));
      between.push(side);
    }
  };

  const wireMidSide = (
    entry: AudioNode,
    between: AudioNode[],
    cabled: readonly number[]
  ) => {
    const splitter = context.createChannelSplitter(2);
    const swapped = context.createChannelMerger(2);
    entry.connect(splitter);
    splitter.connect(swapped, 0, 1);
    splitter.connect(swapped, 1, 0);
    between.push(splitter, swapped);
    for (const position of cabled) {
      const own = context.createGain();
      const other = context.createGain();
      own.gain.value = 0.5;
      other.gain.value = position === 0 ? 0.5 : -0.5;
      entry.connect(own);
      swapped.connect(other);
      own.connect(portFor(position));
      other.connect(portFor(position));
      between.push(own, other);
    }
  };

  const wireBands = (
    entry: AudioNode,
    between: AudioNode[],
    effect: FrequencySplitConfig,
    cabled: readonly number[]
  ) => {
    let remainder: AudioNode = entry;
    for (let band = 0; band < portCapacity(effect); band += 1) {
      const frequency = effect.crossoverFrequencies[band];
      let signal: AudioNode = remainder;
      if (frequency !== undefined) {
        const first = lowpass(context, frequency);
        const second = lowpass(context, frequency);
        const subtract = context.createGain();
        const rest = context.createGain();
        subtract.gain.value = -1;
        remainder.connect(first);
        first.connect(second);
        second.connect(subtract);
        remainder.connect(rest);
        subtract.connect(rest);
        between.push(first, second, subtract, rest);
        signal = second;
        remainder = rest;
      }
      if (cabled.includes(band)) {
        signal.connect(portFor(band));
      }
    }
  };

  const update = ({ effect, cabled }: SplitStageConfig) => {
    settleGain(input, trimOf(effect));
    const next = shapeOf({ cabled, effect });
    if (next === shape) {
      return;
    }
    shape = next;
    layout = layoutOf(effect);
    for (const [position, port] of ports) {
      if (!cabled.includes(position)) {
        safeDisconnect(port, "SplitStage.rewire");
        ports.delete(position);
      }
    }
    const entry = context.createGain();
    const between: AudioNode[] = [];
    input.connect(entry);
    if (effect.type === "StereoComposite") {
      wireStereo(entry, between, cabled);
    } else if (effect.type === "MidSideComposite") {
      wireMidSide(entry, between, cabled);
    } else if (effect.type === "FrequencySplit") {
      wireBands(entry, between, effect, cabled);
    } else {
      for (const position of cabled) {
        entry.connect(portFor(position));
      }
    }
    const old = wiring;
    wiring = { between, entry };
    if (old) {
      entry.gain.value = 0;
      rampGain(entry, 1);
      rampGain(old.entry, 0);
      void delay(LANE_DUCK_MS).then(() => unwire(old));
    }
  };

  update(initial);

  return {
    dispose() {
      if (wiring) {
        unwire(wiring);
      }
      for (const port of ports.values()) {
        safeDisconnect(port, "SplitStage.dispose");
      }
      ports.clear();
    },
    input,
    port: (position) => ports.get(position) ?? null,
    relayouts: (effect) => layoutOf(effect) !== layout,
    update,
  };
}
