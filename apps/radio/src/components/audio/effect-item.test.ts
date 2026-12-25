import { describe, expect, test } from "bun:test";

import { updateEffectInTree } from "@avoid.quest/media/opendaw";

import type { EffectConfig } from "@/lib/audio";
import { offEffect } from "@/lib/audio/dsp/effects/effects.fixture";

import { createEffectResetPatch } from "./effect-item";

describe("effect reset", () => {
  test("clears optional sidechain state", () => {
    const effect = offEffect("Gate", "gate", 0);
    effect.sidechain = { channelId: "deck-b" };

    const [reset] = updateEffectInTree(
      [effect],
      effect.id,
      (current) =>
        ({ ...current, ...createEffectResetPatch(effect) }) as EffectConfig
    );

    expect(reset?.sidechain).toBeUndefined();
  });
});
