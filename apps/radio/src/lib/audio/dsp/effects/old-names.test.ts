import { describe, expect, test } from "bun:test";

import { knobsOf, OPENDAW_EFFECTS } from "@avoid.quest/media/opendaw";

import {
  effectConfigSchema,
  nodeEffectConfigSchema,
} from "./effect-config-schema";
// Each as Radio of December 2026 saved it: with nothing of its own, and with every knob turned.
import saved from "./old-effects.fixture.json";
import { newKnob, oldKnob, withNewNames } from "./old-names";

const shared = {
  dryWet: 0.4,
  enabled: true,
  id: "fx",
  inputGain: 2,
  order: 3,
  outputGain: 1,
};
const rounded = (value: unknown): unknown =>
  JSON.parse(
    JSON.stringify(value, (_, each) =>
      typeof each === "number" ? Number(each.toPrecision(6)) : each
    )
  );

describe("an effect under the name that kit had for it", () => {
  test("reads as openDAW has it, and Node takes it too", () => {
    for (const { after, before } of saved) {
      const stored = { ...shared, ...before };
      const read = effectConfigSchema.parse(stored);
      expect(rounded(read)).toEqual(rounded({ ...shared, ...after }));
      expect(nodeEffectConfigSchema.parse(stored)).toEqual(read);
      // It is saved under its new one, and read as it is from then on.
      expect(withNewNames({ ...read })).toEqual({ ...read });
      expect(effectConfigSchema.parse(read)).toEqual(read);
    }
  });

  test("its Mix is all of the sound when it was never saved, and a third of it for a Free Reverb", () => {
    expect(withNewNames({ type: "cheapReverb" }).dryWet).toBe(0.35);
    expect(withNewNames({ dryWet: 1, type: "cheapReverb" }).dryWet).toBe(1);
    expect(withNewNames({ type: "delay" })).not.toHaveProperty("dryWet");
  });

  test("a choice or a slope saved as text counts as its number", () => {
    const read = (stored: object) =>
      effectConfigSchema.parse({ ...shared, ...stored });
    expect(read({ bandCount: "12", type: "vocoder" })).toMatchObject({
      bandCount: 12,
    });
    expect(read({ highPassOrder: "3", type: "revamp" })).toMatchObject({
      "highPass.order": 2,
    });
  });
});

describe("a knob that had another name", () => {
  const renamed = OPENDAW_EFFECTS.flatMap(({ type }) =>
    knobsOf(type).flatMap(({ key }) => {
      const old = oldKnob(type, key);
      return old === undefined ? [] : [[type, key, old] as const];
    })
  );

  test("is found again from it", () => {
    expect(renamed.length).toBeGreaterThan(20);
    for (const [type, key, old] of renamed) {
      expect(newKnob(type, old)).toBe(key);
      const full = saved.findLast(({ after }) => after.type === type);
      expect([type, Object.keys(full?.before ?? {})]).toEqual([
        type,
        expect.arrayContaining([old]),
      ]);
    }
  });

  test("and every other keeps its own", () => {
    expect(oldKnob("Delay", "feedback")).toBeUndefined();
    expect(newKnob("Delay", "feedback")).toBe("feedback");
    expect(newKnob("Shimmer", "glow")).toBe("glow");
  });
});
