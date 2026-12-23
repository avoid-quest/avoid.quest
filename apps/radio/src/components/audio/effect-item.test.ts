import { describe, expect, test } from "bun:test";

import { updateEffectInTree } from "@avoid.quest/media/opendaw";

import { createDefaultEffectConfig } from "@/lib/audio";
import type { EffectConfig } from "@/lib/audio";
import type { RadioExternalEffectConfig } from "@/lib/audio/dsp/effects/types";

import { createEffectResetPatch } from "./effect-item";

describe("effect reset", () => {
  test("clears optional sidechain state", () => {
    const effect = createDefaultEffectConfig("gate", "gate", 0);
    effect.sidechain = { channelId: "deck-b" };

    const [reset] = updateEffectInTree<RadioExternalEffectConfig>(
      [effect],
      effect.id,
      (current) =>
        ({ ...current, ...createEffectResetPatch(effect) }) as EffectConfig
    );

    expect(reset?.sidechain).toBeUndefined();
  });
});
