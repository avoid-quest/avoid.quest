import { afterEach, describe, expect, test } from "bun:test";

import {
  MAX_EFFECT_TREE_DEPTH,
  openDawFallback,
} from "@avoid.quest/media/opendaw";

import { EffectSource } from "../processor-source";
import { effectConfigSchema } from "./effect-config-schema";
import { Limiter } from "./limiter";
import { createDefaultEffectConfig } from "./registry";
import {
  convertRetiredChain,
  convertRetiredEffect,
  convertRetiredNodes,
  RETIRED_PARAMS,
  withPitchFactor,
} from "./retired-effects";
import { convertEffectConfigToEngine } from "./schema";
import { EFFECT_TYPES, SIDECHAIN_EFFECT_TYPES } from "./types";
import type { StereoChannels } from "./types";

const RATE = 48_000;
const BLOCK = 128;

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

type Process = (
  input: StereoChannels,
  output: StereoChannels,
  from: number,
  to: number
) => void;

function render(input: Float32Array, process: Process): Float32Array {
  const output = new Float32Array(input.length);
  for (let at = 0; at + BLOCK <= input.length; at += BLOCK) {
    const block = input.slice(at, at + BLOCK);
    const left = new Float32Array(BLOCK);
    process([block, block.slice()], [left, new Float32Array(BLOCK)], 0, BLOCK);
    output.set(left, at);
  }
  return output;
}

/** What a stored effect plays now, on Radio's own engine. */
function playsNow(raw: object, input: Float32Array): Float32Array {
  const effect = effectConfigSchema.parse(raw);
  const source = new EffectSource("test", RATE);
  source.addEffect(
    effect.id,
    effect.type,
    convertEffectConfigToEngine(effect),
    0
  );
  source.start();
  return render(input, ([left, right], [outL, outR], from, to) =>
    source.process(left, right, outL, outR, from, to)
  );
}

function levelDb(samples: Float32Array): number {
  return (
    10 * Math.log10(samples.reduce((sum, x) => sum + x * x, 0) / samples.length)
  );
}

describe("a stored Limiter", () => {
  test.each([0, -3, -6, -10, -14, -20, -30, -45, -60])(
    "at %d dB sounds as loud as it did, and never louder",
    (threshold) => {
      const input = music();
      const limiter = new Limiter(RATE);
      limiter.setThreshold(threshold);
      const before = render(input, (from, to, start, end) =>
        limiter.process(from, to, start, end)
      );
      const now = playsNow(stored("limiter", { threshold }), input);
      const difference = levelDb(now) - levelDb(before);
      expect(difference).toBeLessThan(0.1);
      expect(difference).toBeGreaterThan(-1.5);
    }
  );

  test.each([
    [-10, 0.5, 0],
    [-34, 0.25, -0.6],
    [-60, 0, -0.6],
  ])("at %d dB attacks in %d ms with %d dB makeup", (threshold, ...rest) => {
    const [attack, makeup] = rest;
    expect(
      convertRetiredEffect(stored("limiter", { threshold }))
    ).toMatchObject({ attack, makeup });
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
      type: "compressor",
    });
    expect(effect.sidechain).toBeUndefined();
  });
});

describe("a stored Distortion", () => {
  const driven = (amount: number, x: number) => {
    const drive = 1 + 49 * (amount / 100) ** 2;
    return amount === 0
      ? x
      : ((2 / Math.PI) * Math.atan(drive * x)) / Math.sqrt(drive);
  };

  test.each([0, 1, 25, 50, 75, 100])(
    "at %d plays the same samples",
    (amount) => {
      const input = music();
      const now = playsNow(
        stored("distortion", { amount, oversample: "2x" }),
        input
      );
      const furthest = now.reduce(
        (most, value, index) =>
          Math.max(most, Math.abs(value - driven(amount, input[index] ?? 0))),
        0
      );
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
    expect(RETIRED_PARAMS.waveshaper?.patch(100)).toEqual({
      deviceInputGain: expect.closeTo(20 * Math.log10(50), 6),
      deviceOutputGain: expect.closeTo(-10 * Math.log10(50), 6),
      mix: 1,
    });
    expect(RETIRED_PARAMS.waveshaper?.patch(0)).toMatchObject({ mix: 0 });
  });
});

describe("convertRetiredEffect", () => {
  test("converts inside containers and leaves every other effect alone", () => {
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
        { effects: [{ id: "in", threshold: -9, type: "compressor" }], id: "a" },
        { effects: [delay], id: "b" },
      ],
      id: "split",
    });
    expect(convertRetiredEffect(delay)).toBe(delay);
  });

  test.each(EFFECT_TYPES)(
    "a %s with a key opens as openDAW can play it",
    (type) => {
      const sidechain = { channelId: "deck-b" };
      const saved = {
        ...createDefaultEffectConfig(type, "keyed", 0),
        enabled: true,
        sidechain,
      };
      const split = createDefaultEffectConfig("fxComposite", "split", 0);
      const [first, ...others] = split.chains;
      const parent = {
        ...split,
        chains: [{ ...first, effects: [saved] }, ...others],
        enabled: true,
      };
      const hearsIt = SIDECHAIN_EFFECT_TYPES.some((each) => each === type);
      expect(openDawFallback([saved]) === null).toBe(hearsIt);

      const alone = effectConfigSchema.parse(saved);
      const inside = effectConfigSchema.parse(parent);
      expect(openDawFallback([alone, inside])).toBeNull();
      expect(alone.sidechain).toEqual(hearsIt ? sidechain : undefined);
    }
  );

  test("a pitch's saved MIDI knob turns by the factor", () => {
    expect(RETIRED_PARAMS.pitchShifter?.patch(0.5)).toEqual({ semitones: -12 });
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
      stored("pitchShifter", { dryWet: 0.4, semitones })
    );
  });

  test("a pitch goes back to the last release, and comes back from it", () => {
    const now = stored("pitchShifter", { semitones: -5 }, "pitch");
    const chain = [
      { ...stored("fxComposite", {}), chains: [{ effects: [now] }] },
    ];
    const written = JSON.parse(JSON.stringify(chain, withPitchFactor));
    const [old] = written[0].chains[0].effects;
    expect(old.pitchFactor).toBeCloseTo(0.7492, 4);
    expect(convertRetiredChain(written)).toEqual(chain);
    // That release knows and saves only the factor.
    old.pitchFactor = 2;
    expect(convertRetiredEffect(old)).toEqual({ ...now, semitones: 12 });
    expect(withPitchFactor("", stored("delay", { semitones: 1 }))).toEqual(
      stored("delay", { semitones: 1 })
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
    ).toMatchObject({ deviceInputGain: 20 * Math.log10(50), mix: 1 });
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
        { id: "lfo", parameter: "deviceInputGain" },
        { id: "follow", parameter: "threshold" },
        graph.edges[3],
      ],
      moved: ["limit", "dist"],
      nodes: [
        { data: { effect: { type: "compressor" } }, type: "compressor" },
        { data: { effect: { type: "waveshaper" } }, type: "waveshaper" },
        graph.nodes[2],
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
          data: { effect: { chains: [{ effects: [{ type: "compressor" }] }] } },
          type: "fxComposite",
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
      nodes: [node],
    });
  });

  test("leaves a patch without retired FX as it is", () => {
    const current = { ...graph, nodes: graph.nodes.slice(2) };
    expect(convertRetiredNodes(current)).toEqual(current);
    expect(convertRetiredNodes("not a patch")).toBe("not a patch");
  });
});

describe("FX Composite beside a retired effect", () => {
  const page = globalThis as { crossOriginIsolated?: boolean };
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

  const branch = (id: string, pan: number, effects: object[] = []) => ({
    effects,
    gain: 0.5,
    id,
    pan,
  });
  const split = (effects: object[] = []) => ({
    ...stored("fxComposite", {}, "split"),
    chains: [branch("a", 0, effects), branch("b", -1)],
  });
  const gains = (effects: object[]) =>
    (convertRetiredChain(effects) as { chains?: { gain: number }[] }[])
      .find(({ chains }) => chains)
      ?.chains?.map(({ gain }) => gain);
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
