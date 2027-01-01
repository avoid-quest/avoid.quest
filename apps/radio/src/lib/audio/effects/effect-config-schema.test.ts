import { describe, expect, test } from "bun:test";

import { knobsOf, MAX_EFFECT_TREE_DEPTH } from "@avoid.quest/media/opendaw";

import { offEffect } from "@/lib/audio/effects/effects.fixture";

import {
  effectConfigSchema,
  MAX_CHAIN_GAIN,
  nodeEffectConfigSchema,
} from "./effect-config-schema";
import { EFFECT_TYPES } from "./types";
import type { EffectConfig, EffectType } from "./types";

const SCHEMAS = { node: nodeEffectConfigSchema, stored: effectConfigSchema };

/** `levels` Splits inside each other, each holding the next in its chain. */
function nestedSplits(levels: number): unknown {
  let inner: unknown = offEffect("Compressor", "leaf", 0);
  for (let level = levels; level > 0; level -= 1) {
    const outer = offEffect("AudioEffectComposite", `split-${level}`, 0);
    inner = {
      ...outer,
      chains: [
        {
          ...outer.chains[0],
          effects: [inner],
          id: `chain-${level}`,
        },
      ],
    };
  }
  return inner;
}

const split = () => offEffect("AudioEffectComposite", "split");

describe.each(Object.entries(SCHEMAS))("%s effect config", (_, schema) => {
  test("accepts every effect's defaults", () => {
    for (const type of EFFECT_TYPES) {
      const config = offEffect(type, `${type}-1`, 0);
      expect(schema.safeParse(config).success).toBe(true);
    }
  });

  test("refuses a mistyped effect param", () => {
    const config = {
      ...offEffect("Compressor", "comp", 0),
      threshold: "bad",
    };
    expect(schema.safeParse(config).success).toBe(false);
  });

  test("refuses a universal param outside its range", () => {
    const base = offEffect("Compressor", "comp", 0);
    for (const patch of [
      { inputGain: 1e12 },
      { outputGain: -1 },
      { dryWet: 2 },
    ]) {
      expect(schema.safeParse({ ...base, ...patch }).success).toBe(false);
    }
  });

  test("brings a number past any knob, then or now, to where one ends", () => {
    const loud = (type: EffectType, knob: string, value = 1e12): unknown =>
      Reflect.get(
        schema.parse({ ...offEffect(type, "fx"), [knob]: value }),
        knob
      );
    expect(loud("Compressor", "makeup")).toBe(40);
    expect(loud("Compressor", "makeup", -1e12)).toBe(-40);
    // openDAW's own ends at 24 dB; the one that Radio had went to 40.
    expect(loud("Revamp", "midBell.gain", 40)).toBe(40);
    expect(loud("Revamp", "midBell.gain")).toBe(40);
    const inside = split();
    const [first, second] = inside.chains;
    const effects = [{ ...offEffect("Compressor", "in"), makeup: 1e12 }];
    expect(
      schema.parse({ ...inside, chains: [{ ...first, effects }, second] })
    ).toMatchObject({ chains: [{ effects: [{ makeup: 40 }] }, {}] });
  });

  test("reads a choice that openDAW doesn't have as the one that it starts with", () => {
    const shape = offEffect("Waveshaper", "shape");
    expect(schema.parse({ ...shape, equation: "gone" })).toMatchObject({
      equation: shape.equation,
    });
  });

  test("refuses effects nested deeper than the engine allows", () => {
    expect(schema.safeParse(nestedSplits(MAX_EFFECT_TREE_DEPTH)).success).toBe(
      true
    );
    expect(
      schema.safeParse(nestedSplits(MAX_EFFECT_TREE_DEPTH + 1)).success
    ).toBe(false);
  });

  test("refuses a hostile nesting without overflowing the stack", () => {
    expect(schema.safeParse(nestedSplits(20_000)).success).toBe(false);
  });
});

describe("effectConfigSchema (stored)", () => {
  test("keeps a compiled Post-FX trim above the slider", () => {
    const config = {
      ...offEffect("Compressor", "comp", 0),
      outputGain: 8,
    };
    expect(effectConfigSchema.parse(config).outputGain).toBe(8);
  });
});

const refuses = (config: unknown) =>
  expect(nodeEffectConfigSchema.safeParse(config).success).toBe(false);

const compressor = (id: string): EffectConfig => offEffect("Compressor", id, 0);

describe("nodeEffectConfigSchema", () => {
  test.each(EFFECT_TYPES.map((type) => [type]))(
    "reads a %s as its palette node and its controls' ends set it",
    (type) => {
      const config = offEffect(type, "fx", 0);
      expect(nodeEffectConfigSchema.safeParse(config).success).toBe(true);
      for (const param of knobsOf(type)) {
        for (const value of [param.min, param.max]) {
          expect(
            nodeEffectConfigSchema.safeParse({ ...config, [param.key]: value })
              .success
          ).toBe(true);
        }
      }
    }
  );

  test("refuses a Post-FX trim past its slider", () => {
    refuses({
      ...offEffect("Compressor", "comp", 0),
      outputGain: 8,
    });
  });

  test("refuses a branch gain past the Branch gain slider", () => {
    const config = split();
    const [first, second] = config.chains;
    for (const gain of [MAX_CHAIN_GAIN + 0.01, -1, 1e12]) {
      refuses({ ...config, chains: [{ ...first, gain }, second] });
    }
    expect(
      nodeEffectConfigSchema.safeParse({
        ...config,
        chains: [{ ...first, gain: MAX_CHAIN_GAIN }, second],
      }).success
    ).toBe(true);
  });

  test("refuses an effect or chain id used twice in the tree", () => {
    const config = split();
    const [first, second] = config.chains;
    if (!(first && second)) {
      throw new Error("A Split starts with two chains");
    }
    refuses({ ...config, chains: [first, { ...second, id: first.id }] });
    refuses({
      ...config,
      chains: [
        { ...first, effects: [compressor("twin")] },
        { ...second, effects: [compressor("twin")] },
      ],
    });
    refuses({
      ...config,
      chains: [{ ...first, effects: [compressor("split")] }],
    });
  });
});
