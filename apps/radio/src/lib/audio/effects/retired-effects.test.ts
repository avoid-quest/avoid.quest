import { afterEach, describe, expect, test } from "bun:test";

import {
  describeEffect,
  MAX_EFFECT_TREE_DEPTH,
  openDawFallback,
} from "@avoid.quest/media/opendaw";
import { dbToGain, Waveshaper } from "@opendaw/lib-dsp";
import { z } from "zod";

import { partOf } from "@/lib/test-values";

import { effectConfigSchema } from "./effect-config-schema";
import { offEffect } from "./effects.fixture";
import {
  convertRetiredChain,
  convertRetiredEffect,
  convertRetiredNodes,
  RETIRED_PARAMS,
} from "./retired-effects";
import { EFFECT_TYPES } from "./types";
import { numberOf } from "./values";

const RATE = 48_000;

const stored = (type: string, params: object, id = "fx") => ({
  dryWet: 1,
  enabled: true,
  id,
  inputGain: 1,
  order: 0,
  outputGain: 1,
  type,
  ...params,
});

/** Two seconds of beats, a bass and a chord, peaking near full scale. */
function music(): Float32Array {
  let noise = 1;
  return Float32Array.from({ length: RATE * 2 }, (_, index) => {
    const time = index / RATE;
    const beat = Math.exp(-((time * 2) % 1) * 9);
    noise = (noise * 16_807) % 2_147_483_647;
    const chord = [220, 277.2, 329.6, 1318.5]
      .map((hz) => Math.sin(2 * Math.PI * hz * time))
      .reduce((sum, value) => sum + value, 0);
    return (
      0.45 * beat * Math.sin(2 * Math.PI * 55 * time) +
      0.25 * beat * (noise / 1_073_741_824 - 1) +
      0.07 * chord
    );
  });
}

/** What openDAW's Waveshaper plays of a stored Distortion, with the gains and the mix around it. */
function playsNow(raw: object, input: Float32Array): Float32Array {
  const effect = effectConfigSchema.parse(raw);
  expect(effect).toMatchObject({ equation: "arctan", type: "Waveshaper" });
  const { dryWet } = effect;
  const drive = dbToGain(numberOf(effect, "device.inputGain"));
  const level = dbToGain(numberOf(effect, "device.outputGain"));
  const mix = numberOf(effect, "mix");
  return input.map((x) => {
    const shaped = Waveshaper.apply(x * drive, "arctan");
    const device = (1 - mix) * x + mix * level * shaped;
    return effect.outputGain * ((1 - dryWet) * x + dryWet * device);
  });
}

function levelDb(samples: Float32Array): number {
  return (
    10 * Math.log10(samples.reduce((sum, x) => sum + x * x, 0) / samples.length)
  );
}

describe("a stored Limiter", () => {
  // With these settings openDAW's Compressor played `music` this many dB quieter than Radio's own
  // Limiter had, and never louder: recorded in Chromium, Firefox and WebKit on 25 December 2026.
  test.each([
    // 0.0
    [0, 0.5, 0],
    // 0.0
    [-3, 0.5, 0],
    // 0.2
    [-6, 0.5, 0],
    // 0.3
    [-10, 0.5, 0],
    // 0.5
    [-14, 0.5, 0],
    // 1.2
    [-20, 0.425, -0.3],
    // 0.5
    [-30, 0.3, -0.6],
    [-34, 0.25, -0.6],
    // 0.8
    [-45, 0.1125, -0.6],
    // 1.2
    [-60, 0, -0.6],
  ])("at %d dB attacks in %d ms with %d dB makeup", (threshold, ...rest) => {
    const [attack, makeup] = rest;
    expect(
      effectConfigSchema.parse(stored("limiter", { threshold }))
    ).toMatchObject({
      attack: expect.closeTo(attack, 10),
      autoattack: false,
      automakeup: false,
      autorelease: false,
      inputgain: 0,
      knee: 0,
      lookahead: false,
      makeup: expect.closeTo(makeup, 10),
      mix: 1,
      ratio: 24,
      release: 5,
      threshold,
      type: "Compressor",
    });
  });

  test("keeps its threshold, mix and trims, and gets no key", () => {
    const effect = effectConfigSchema.parse(
      stored("limiter", {
        dryWet: 0.4,
        inputGain: 2,
        outputGain: 0.5,
        sidechain: { channelId: "deck-b" },
        threshold: -24.5,
      })
    );
    expect(effect).toMatchObject({
      dryWet: 0.4,
      inputGain: 2,
      outputGain: 0.5,
      threshold: -24.5,
      type: "Compressor",
    });
    expect(effect.sidechain).toBeUndefined();
  });
});

const driven = (amount: number, x: number) => {
  const drive = 1 + 49 * (amount / 100) ** 2;
  return amount === 0
    ? x
    : ((2 / Math.PI) * Math.atan(drive * x)) / Math.sqrt(drive);
};

describe("a stored Distortion", () => {
  test.each([0, 1, 25, 50, 75, 100])(
    "at %d plays the same samples",
    (amount) => {
      const input = music();
      const now = playsNow(
        stored("distortion", { amount, oversample: "2x" }),
        input
      );
      let furthest = 0;
      for (const [index, value] of now.entries()) {
        furthest = Math.max(
          furthest,
          Math.abs(value - driven(amount, input[index] ?? 0))
        );
      }
      expect(furthest).toBeLessThan(1e-5);
    }
  );

  test.each([
    ["2x", 15],
    ["4x", 22],
  ])("at %s mixed with the dry sound is never louder", (oversample, late) => {
    const input = music();
    for (const dryWet of [0.1, 0.25, 0.5, 0.75, 0.9]) {
      const before = input.map(
        (x, index) =>
          (1 - dryWet) * x + dryWet * driven(50, input[index - late] ?? 0)
      );
      const raw = stored("distortion", { amount: 50, dryWet, oversample });
      const difference = levelDb(playsNow(raw, input)) - levelDb(before);
      expect(difference).toBeLessThan(0.1);
      expect(difference).toBeGreaterThan(-3.5);
    }
  });

  test("at 0 lets the sound through, however it is mixed", () => {
    const input = music();
    const raw = { amount: 0, dryWet: 0.5, oversample: "4x" };
    const now = playsNow(stored("distortion", raw), input);
    expect(levelDb(now)).toBeCloseTo(levelDb(input), 5);
  });

  test("keeps a level above the slider, as Node saves it for a loud cable", () => {
    const raw = stored("distortion", { amount: 50, outputGain: 8 });
    expect(effectConfigSchema.parse(raw).outputGain).toBe(8);
  });

  test("its saved MIDI knob moves drive and level together", () => {
    expect(RETIRED_PARAMS.Waveshaper?.patch(100)).toEqual({
      "device.inputGain": expect.closeTo(20 * Math.log10(50), 6),
      "device.outputGain": expect.closeTo(-10 * Math.log10(50), 6),
      mix: 1,
    });
    expect(RETIRED_PARAMS.Waveshaper?.patch(0)).toMatchObject({ mix: 0 });
  });
});

describe("convertRetiredEffect", () => {
  test("converts inside containers, and gives every other effect openDAW's names", () => {
    const delay = stored("delay", { feedback: 0.3 }, "echo");
    const split = {
      ...stored("fxComposite", {}, "split"),
      chains: [
        { effects: [stored("limiter", { threshold: -9 }, "in")], id: "a" },
        { effects: [delay], id: "b" },
      ],
    };
    expect(convertRetiredEffect(split)).toMatchObject({
      chains: [
        { effects: [{ id: "in", threshold: -9, type: "Compressor" }], id: "a" },
        { effects: [{ feedback: 0.3, id: "echo", type: "Delay" }], id: "b" },
      ],
      id: "split",
      type: "AudioEffectComposite",
    });
    const now = convertRetiredEffect(delay);
    expect(convertRetiredEffect(now)).toBe(now);
  });

  test.each(EFFECT_TYPES)(
    "a %s with a key opens as openDAW can play it",
    (type) => {
      const sidechain = { channelId: "deck-b" };
      const saved = {
        ...offEffect(type, "keyed"),
        enabled: true,
        sidechain,
      };
      const split = offEffect("AudioEffectComposite", "split");
      const [first, ...others] = split.chains;
      const parent = {
        ...split,
        chains: [{ ...first, effects: [saved] }, ...others],
        enabled: true,
      };
      const hearsIt = describeEffect(type).sidechain !== undefined;
      expect(openDawFallback([saved]) === null).toBe(hearsIt);

      const alone = effectConfigSchema.parse(saved);
      const inside = effectConfigSchema.parse(parent);
      expect(openDawFallback([alone, inside])).toBeNull();
      expect(alone.sidechain).toEqual(hearsIt ? sidechain : undefined);
    }
  );

  test("a pitch's saved MIDI knob turns by the factor", () => {
    expect(RETIRED_PARAMS.PitchShifter?.patch(0.5)).toEqual({ semitones: -12 });
  });

  test.each([
    [0.25, -24],
    [0.5, -12],
    [0.75, -4.98],
    [1, 0],
    [1.5, 7.02],
    [4, 24],
    [9, 24],
    ["high", 0],
  ])("a pitch factor of %p moves by %p semitones", (pitchFactor, semitones) => {
    const pitch = { dryWet: 0.4, pitchFactor };
    expect(convertRetiredEffect(stored("pitchShifter", pitch))).toEqual(
      stored("PitchShifter", { dryWet: 0.4, semitones })
    );
  });

  test("takes the nearest value its old control could hold", () => {
    expect(
      convertRetiredEffect(stored("limiter", { threshold: -90 }))
    ).toMatchObject({ threshold: -60 });
    expect(
      convertRetiredEffect(stored("limiter", { threshold: "loud" }))
    ).toMatchObject({ makeup: 0, threshold: 0 });
    expect(
      convertRetiredEffect(stored("distortion", { amount: 400 }))
    ).toMatchObject({ "device.inputGain": 20 * Math.log10(50), mix: 1 });
  });

  test("leaves a tree nested past the limit for the schema to refuse", () => {
    let deep: object = stored("limiter", { threshold: 0 });
    for (let depth = 0; depth < 50_000; depth += 1) {
      deep = {
        ...stored("fxComposite", {}, `c${depth}`),
        chains: [{ effects: [deep] }],
      };
    }
    expect(effectConfigSchema.safeParse(deep).success).toBe(false);
    expect(MAX_EFFECT_TREE_DEPTH).toBeLessThan(50_000);
  });
});

describe("convertRetiredNodes", () => {
  const graph = {
    edges: [
      { id: "audio", target: "limit", targetHandle: "in:audio:main" },
      {
        id: "lfo",
        parameter: "amount",
        target: "dist",
        targetHandle: "in:control:parameter",
      },
      {
        id: "follow",
        parameter: "threshold",
        target: "limit",
        targetHandle: "in:control:parameter",
      },
      {
        id: "other",
        parameter: "amount",
        target: "fold",
        targetHandle: "in:control:parameter",
      },
    ],
    nodes: [
      {
        data: { effect: stored("limiter", { threshold: -12 }, "limit") },
        id: "limit",
        type: "limiter",
      },
      {
        data: { effect: stored("distortion", { amount: 50 }, "dist") },
        id: "dist",
        type: "distortion",
      },
      {
        data: { effect: stored("fold", {}, "fold") },
        id: "fold",
        type: "fold",
      },
    ],
  };

  test("changes node and effect together, and names those that played", () => {
    expect(convertRetiredNodes(graph)).toMatchObject({
      edges: [
        graph.edges[0],
        { id: "lfo", parameter: "device.inputGain" },
        { id: "follow", parameter: "threshold" },
        { id: "other", parameter: "drive" },
      ],
      moved: ["limit", "dist"],
      nodes: [
        { data: { effect: { type: "Compressor" } }, type: "Compressor" },
        { data: { effect: { type: "Waveshaper" } }, type: "Waveshaper" },
        { data: { effect: { type: "Fold" } }, type: "Fold" },
      ],
    });
  });

  test("converts an effect an import nested in a container node", () => {
    const inner = stored("limiter", { threshold: -12 }, "in");
    const split = {
      ...stored("fxComposite", {}, "split"),
      chains: [{ effects: [inner], id: "a" }],
    };
    expect(
      convertRetiredNodes({
        nodes: [{ data: { effect: split }, id: "split", type: "fxComposite" }],
      })
    ).toMatchObject({
      nodes: [
        {
          data: { effect: { chains: [{ effects: [{ type: "Compressor" }] }] } },
          type: "AudioEffectComposite",
        },
      ],
    });
  });

  test("leaves a node whose effect is of another type for the schema to refuse", () => {
    const node = {
      data: { effect: stored("delay", {}, "limit") },
      id: "limit",
      type: "limiter",
    };
    expect(convertRetiredNodes({ nodes: [node] })).toMatchObject({
      nodes: [{ data: { effect: { type: "Delay" } }, type: "limiter" }],
    });
  });

  test("leaves a patch as it is once it is converted", () => {
    const current = convertRetiredNodes(graph);
    expect(convertRetiredNodes(current)).toEqual(current);
    expect(convertRetiredNodes("not a patch")).toBe("not a patch");
  });
});

const branch = (id: string, pan: number, effects: object[] = []) => ({
  effects,
  gain: 0.5,
  id,
  pan,
});

const gains = (effects: object[]) =>
  z
    .array(z.object({ gain: z.number() }))
    .parse(
      convertRetiredChain(effects)
        .map((effect) => partOf(effect, "chains"))
        .find(Boolean)
    )
    .map(({ gain }) => gain);

describe("FX Composite beside a retired effect", () => {
  const page: { crossOriginIsolated?: boolean } = globalThis;
  const { AudioWorkletNode } = globalThis;

  /** Whether openDAW runs here, as in Chromium, or not, as in Safari. */
  function openDawRuns(runs: boolean) {
    page.crossOriginIsolated = runs;
    Object.assign(globalThis, {
      AudioWorkletNode: runs ? class {} : AudioWorkletNode,
    });
  }
  afterEach(() => {
    delete page.crossOriginIsolated;
    Object.assign(globalThis, { AudioWorkletNode });
  });

  const split = (effects: object[] = []) => ({
    ...stored("fxComposite", {}, "split"),
    chains: [branch("a", 0, effects), branch("b", -1)],
  });
  const limiter = stored("limiter", { threshold: -9 }, "limit");

  test("plays its branches as Radio's own engine did once openDAW takes the chain", () => {
    openDawRuns(true);
    const pitch = stored("pitchShifter", { pitchFactor: 2 }, "pitch");
    for (const effects of [
      [split(), limiter],
      [split([limiter])],
      [split(), pitch],
    ]) {
      const [middle, side] = gains(effects) ?? [];
      // Equal power: 3 dB down in the middle, nothing at a side.
      expect(middle).toBeCloseTo(0.5 * Math.SQRT1_2, 10);
      expect(side).toBeCloseTo(0.5, 10);
    }
  });

  test("keeps its gains where the engine stays the same", () => {
    openDawRuns(true);
    expect(gains([split(), { ...limiter, enabled: false }])).toEqual([
      0.5, 0.5,
    ]);
    // Written by this release, for the last one too: it moved before.
    const moved = { pitchFactor: 2, semitones: 12 };
    expect(gains([split(), stored("pitchShifter", moved)])).toEqual([0.5, 0.5]);
    // A Band Split's branches play the same on both engines.
    expect(gains([{ ...split(), type: "frequencySplit" }, limiter])).toEqual([
      0.5, 0.5,
    ]);
    openDawRuns(false);
    expect(gains([split(), limiter])).toEqual([0.5, 0.5]);
  });
});
