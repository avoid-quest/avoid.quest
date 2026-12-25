import { describe, expect, test } from "bun:test";

import { offEffect } from "@/lib/audio/dsp/effects/effects.fixture";

import { effectsUseTempo } from "./effect-chain";

describe("effectsUseTempo", () => {
  test("is false for effects that never follow the synced tempo", () => {
    expect(effectsUseTempo([offEffect("Gate", "gate", 0)])).toBe(false);
  });

  test("detects top-level tempo-synced effects", () => {
    expect(effectsUseTempo([offEffect("Delay", "Delay", 0)])).toBe(true);
  });

  test.each([
    "AudioEffectComposite",
    "StereoComposite",
    "FrequencySplit",
  ] as const)("detects tempo-synced effects nested in %s", (type) => {
    const container = offEffect(type, type, 0);
    const empty = effectsUseTempo([container]);
    const [, chain] = container.chains;
    if (!chain) {
      throw new Error("container has no second chain");
    }
    chain.effects = [offEffect("Tidal", "Tidal", 0)];

    expect(empty).toBe(false);
    expect(effectsUseTempo([container])).toBe(true);
  });
});
