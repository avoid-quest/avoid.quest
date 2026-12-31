import { describe, expect, test } from "bun:test";

import { offEffect } from "@/lib/audio/effects/effects.fixture";
import { delay } from "@/lib/delay";
import { instanceOf, standIn } from "@/lib/test-values";

import {
  OfflineGraph,
  OfflineNode,
  residualDb,
  testProgram,
} from "./offline-graph";
import { LANE_DUCK_MS } from "./ramps";
import { createSplitStage } from "./split-stage";
import type { SplitEffect } from "./split-stage";

const FRAMES = 9600;
/** Checked over the last 100 ms, once the filters have settled. */
const TAIL = 4800;

/** A split as the registry makes it, a Band Split at two bands. */
function split(
  type: SplitEffect["type"],
  overrides: Partial<SplitEffect> = {}
): SplitEffect {
  const base: SplitEffect = offEffect(type, "split", 0);
  return {
    ...base,
    ...(base.type === "FrequencySplit"
      ? { chains: base.chains.slice(0, 2), crossoverFrequencies: [1000] }
      : {}),
    enabled: true,
    ...overrides,
  } as SplitEffect;
}

/** Renders `effect` with `cabled` ports, each port and their sum. */
function render(effect: SplitEffect, cabled: number[], sampleRate?: number) {
  const graph = new OfflineGraph(sampleRate);
  const [left, right] = testProgram(FRAMES);
  const source = graph.createSource(left, right);
  const stage = createSplitStage(standIn<BaseAudioContext>(graph), {
    cabled,
    effect,
  });
  source.connect(instanceOf(OfflineNode, stage.input));
  const sum = graph.createGain();
  for (const position of cabled) {
    instanceOf(OfflineNode, stage.port(position)).connect(sum);
  }
  return {
    graph,
    input: [left, right],
    port: (position: number) =>
      graph.render(instanceOf(OfflineNode, stage.port(position)), FRAMES),
    stage,
    sum: () => graph.render(sum, FRAMES),
  };
}

describe("createSplitStage", () => {
  test("stereo split ports carry independent left and right signals", () => {
    const { input, port } = render(split("StereoComposite"), [0, 1]);
    const silence = new Float32Array(FRAMES);

    expect(residualDb(port(0), [input[0], silence], TAIL)).toBeLessThan(-90);
    expect(residualDb(port(1), [silence, input[1]], TAIL)).toBeLessThan(-90);
  });

  test("Mid/Side Split ports carry what both sides share and what sets them apart, and sum to the input", () => {
    const { input, port } = render(split("MidSideComposite"), [0, 1]);
    const [left = new Float32Array(FRAMES), right = left] = input;
    const mid = left.map((sample, at) => (sample + (right[at] ?? 0)) / 2);
    const side = left.map((sample, at) => (sample - (right[at] ?? 0)) / 2);
    const [heardMid, heardSide] = [port(0), port(1)];

    expect(residualDb(heardMid, [mid, mid], TAIL)).toBeLessThan(-90);
    expect(
      residualDb(heardSide, [side, side.map((sample) => -sample)], TAIL)
    ).toBeLessThan(-90);
    const both = heardMid.map((channel, of) =>
      channel.map((sample, at) => sample + (heardSide[of]?.[at] ?? 0))
    );
    expect(residualDb(both, input, TAIL)).toBeLessThan(-90);
  });

  test("Split ports each carry the whole signal", () => {
    const { input, port } = render(split("AudioEffectComposite"), [0, 2]);
    expect(residualDb(port(0), input, TAIL)).toBeLessThan(-90);
    expect(residualDb(port(2), input, TAIL)).toBeLessThan(-90);
  });

  test("a crossover at or past Nyquist passes everything into the band below", () => {
    // 20 kHz is past a 32 kHz context's 16 kHz Nyquist.
    const effect = split("FrequencySplit", { crossoverFrequencies: [20_000] });
    const { input, port } = render(effect, [0, 1], 32_000);
    const silence = [new Float32Array(FRAMES), new Float32Array(FRAMES)];
    expect(residualDb(port(0), input, TAIL)).toBeLessThan(-90);
    expect(residualDb(port(1), silence, TAIL)).toBeLessThan(-90);
  });

  test("the signal trim precedes every port and follows the enabled state in place", () => {
    const effect = split("AudioEffectComposite", { signalGain: 0.5 });
    const { input, port, stage } = render(effect, [0, 1]);
    const half = input.map((channel) => channel.map((sample) => sample * 0.5));
    expect(residualDb(port(0), half, TAIL)).toBeLessThan(-90);
    expect(residualDb(port(1), half, TAIL)).toBeLessThan(-90);

    stage.update({ cabled: [0, 1], effect: { ...effect, signalGain: 0 } });
    expect(
      port(0).every((channel) => channel.every((sample) => sample === 0))
    ).toBe(true);
    stage.update({ cabled: [0, 1], effect: { ...effect, enabled: false } });
    expect(residualDb(port(0), input, TAIL)).toBeLessThan(-90);
  });

  test("a stage made with its trim at 0 is silent from the start", () => {
    const { graph, port } = render(
      split("AudioEffectComposite", { signalGain: 0 }),
      [0]
    );
    graph.progress = 0.5;
    expect(
      port(0).every((channel) => channel.every((sample) => sample === 0))
    ).toBe(true);
  });

  test("Band Split ports keep their bands, on or off, and sum to the input", () => {
    for (const overrides of [{ enabled: false }, { enabled: true }]) {
      const bands = split("FrequencySplit", overrides);
      const effect = {
        ...bands,
        chains: bands.chains.slice(0, 3),
        crossoverFrequencies: [300, 2000],
      } as SplitEffect;
      const { input, port, sum } = render(effect, [0, 1, 2]);
      expect(residualDb(sum(), input, TAIL)).toBeLessThan(-60);
      // The low band holds the 110 Hz tone, not the 7 kHz one.
      const low = port(0);
      const high = port(2);
      expect(residualDb(low, [new Float32Array(FRAMES)], TAIL)).toBeGreaterThan(
        residualDb(high, [new Float32Array(FRAMES)], TAIL)
      );
    }
  });

  test("its input and cabled ports stay the same nodes across a crossover move", () => {
    const effect = split("FrequencySplit") as Extract<
      SplitEffect,
      { type: "FrequencySplit" }
    >;
    const { input, stage, sum } = render(effect, [0, 1]);
    const entry = stage.input;
    const low = stage.port(0);

    stage.update({
      cabled: [0, 1],
      effect: { ...effect, crossoverFrequencies: [800] },
    });

    expect(stage.input).toBe(entry);
    expect(stage.port(0)).toBe(low);
    expect(residualDb(sum(), input, TAIL)).toBeLessThan(-60);
    // An uncabled port has no output.
    stage.update({ cabled: [0], effect });
    expect(stage.port(1)).toBeNull();
  });

  test("a crossover move fades the new bands in over the old, then lets the old go", async () => {
    const effect = split("FrequencySplit") as Extract<
      SplitEffect,
      { type: "FrequencySplit" }
    >;
    const moved = { ...effect, crossoverFrequencies: [300] };
    const { graph, port, stage } = render(effect, [0, 1]);
    const before = render(effect, [0, 1]);
    const after = render(moved, [0, 1]);
    const blend = (signals: Float32Array[][]) =>
      signals[0]?.map((channel, side) =>
        channel.map((_, frame) =>
          signals.reduce(
            (total, signal) => total + 0.5 * (signal[side]?.[frame] ?? 0),
            0
          )
        )
      ) ?? [];

    stage.update({ cabled: [0, 1], effect: moved });
    // Half way through the fade, each band is half the old, half the new.
    graph.progress = 0.5;
    for (const position of [0, 1]) {
      expect(
        residualDb(
          port(position),
          blend([before.port(position), after.port(position)]),
          TAIL
        )
      ).toBeLessThan(-90);
    }
    graph.progress = 1;
    expect(residualDb(port(0), after.port(0), TAIL)).toBeLessThan(-90);

    // Once it faded out, the old wiring no longer reaches the ports.
    await delay(LANE_DUCK_MS);
    graph.progress = 0.5;
    expect(residualDb(port(0), blend([after.port(0)]), TAIL)).toBeLessThan(-90);
  });
});
