import { describe, expect, test } from "bun:test";

import { EffectSource } from "../processor-source";
import { createDefaultEffectConfig } from "./registry";
import { convertEffectConfigToEngine } from "./schema";
import type { EffectConfig } from "./types";

const RATE = 48_000;
const BLOCK = 128;
/** Kit's pitch shifter comes out 0.15 seconds late. */
const LATE = 0.15 * RATE;

const tone = Float32Array.from({ length: 150 * BLOCK }, (_, index) =>
  Math.sin((2 * Math.PI * 300 * index) / RATE)
);

/** What Radio's own engine makes of the tone on the left. */
function play(effect: EffectConfig): Float32Array {
  const source = new EffectSource("late", RATE);
  source.addEffect(
    effect.id,
    effect.type,
    convertEffectConfigToEngine(effect),
    0
  );
  source.start();
  const output = new Float32Array(tone.length);
  for (let from = 0; from < tone.length; from += BLOCK) {
    const block = tone.subarray(from, from + BLOCK);
    const out = output.subarray(from, from + BLOCK);
    source.process(block, block, out, new Float32Array(BLOCK), 0, BLOCK);
  }
  return output;
}

const loudest = (sound: Float32Array) => Math.max(...sound.map(Math.abs));

describe("effects that come out late", () => {
  const pitch = {
    ...createDefaultEffectConfig("pitchShifter", "pitch", 0),
    enabled: true,
  };
  const autotune = {
    ...createDefaultEffectConfig("autotune", "tune", 0),
    amount: 0,
    enabled: true,
  };
  const split = createDefaultEffectConfig("fxComposite", "split", 0);
  const inBranch = {
    ...split,
    chains: split.chains.slice(0, 1).map((chain) => ({
      ...chain,
      effects: [{ ...pitch, dryWet: 0.4 }],
      gain: 1,
      pan: -1,
    })),
    enabled: true,
  };

  test.each([
    ["Pitch Shifter", { ...pitch, dryWet: 0.4 }],
    ["Autotune", { ...autotune, dryWet: 0.4 }],
    ["Pitch Shifter in a branch", inBranch],
  ] as [string, EffectConfig][])(
    "%s mixes with the dry sound as late as itself",
    (_, effect) => {
      // At 0 semitones both are the same sound: apart, they would cancel.
      const off = play(effect)
        .subarray(LATE + 2 * BLOCK)
        .map((value, index) => value - (tone[index + 2 * BLOCK] ?? 0));
      expect(loudest(off)).toBeLessThan(0.001);
    }
  );

  test("the pre-trim is the shifted sound's alone", () => {
    const output = play({ ...pitch, dryWet: 0.5, inputGain: 3 });
    expect(loudest(output.subarray(LATE + 4000))).toBeCloseTo(2, 2);
  });
});
