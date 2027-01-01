import { describe, expect, test } from "bun:test";

import { updateEffectInTree } from "@avoid.quest/media/opendaw";

import { offEffect } from "@/lib/audio/effects/effects.fixture";

import { createEffectResetPatch } from "./effect-item";

describe("effect reset", () => {
  test("clears optional sidechain state", () => {
    const effect = offEffect("Gate", "gate", 0);
    effect.sidechain = { channelId: "deck-b" };

    const [reset] = updateEffectInTree([effect], effect.id, (current) => {
      const next = { ...current };
      return Object.assign(next, createEffectResetPatch(effect));
    });

    expect(reset?.sidechain).toBeUndefined();
  });
});
