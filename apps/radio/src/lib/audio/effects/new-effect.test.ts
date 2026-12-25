import { expect, test } from "bun:test";

import { createEffectResetPatch } from "@/components/audio/effect-item";
import { createDjDeckEffectChange } from "@/lib/dj-deck";
import { createNodeEffectConfig } from "@/lib/node-graph/catalogue";

import { offEffect } from "./effects.fixture";
import { newEffect } from "./new-effect";
import { EFFECT_TYPES } from "./types";

test.each(EFFECT_TYPES)(
  "a new %s is off, and as openDAW starts it but for an Autotune's scale",
  (type) => {
    expect(newEffect(type, "fx", 2)).toEqual({
      ...offEffect(type, "fx", 2),
      ...(type === "Autotune" && { scale: 0 }),
    });
  }
);

test("an Autotune starts chromatic on a deck and in Node, and goes back to that on a reset", () => {
  expect(createDjDeckEffectChange("Autotune", "tune")).toMatchObject({
    change: { effect: { scale: 0 }, type: "add" },
  });
  expect(createNodeEffectConfig("Autotune", "tune")).toMatchObject({
    scale: 0,
  });
  const major = { ...offEffect("Autotune", "tune", 1), scale: 1 };
  expect(createEffectResetPatch(major)).toMatchObject({ order: 1, scale: 0 });
});
