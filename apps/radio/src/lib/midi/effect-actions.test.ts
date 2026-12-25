import { describe, expect, test } from "bun:test";

import { OPENDAW_EFFECT_TYPES } from "@avoid.quest/media/opendaw";

import { createDefaultEffectConfig } from "@/lib/audio/dsp/effects/registry";
import type { EffectConfig } from "@/lib/audio/dsp/effects/types";
import type { ChannelEffectsChange } from "@/lib/channel-effects";

import { createEffectMidiActions } from "./effect-actions.fixture";
import type { EffectChangeFactory } from "./effect-actions.fixture";

const eq = createDefaultEffectConfig("revamp", "eq", 0);

/** The patch a CC value sends to one of the deck's effect knobs. */
function patchFor(
  param: string,
  value: number,
  effect: EffectConfig = eq
): Record<string, unknown> {
  let change: ChannelEffectsChange | null = null;
  const actions = createEffectMidiActions({
    change: (factory: EffectChangeFactory) => {
      change = factory([effect]);
    },
    deckId: "deck-a",
    tree: [effect],
  });
  actions
    .find((action) => action.targetId === `deck-a:effect:${effect.id}:${param}`)
    ?.dispatch(value);
  return (change as { patch?: Record<string, unknown> } | null)?.patch ?? {};
}

describe("deck effect MIDI actions", () => {
  test("every knob reads back where it was put, a branch's too", () => {
    for (const type of OPENDAW_EFFECT_TYPES) {
      let tree: EffectConfig[] = [createDefaultEffectConfig(type, "x", 0)];
      const actions = createEffectMidiActions({
        change: (factory) => {
          const change = factory(tree);
          tree = tree.map((effect) => {
            if (change?.type === "update") {
              return { ...effect, ...change.patch } as EffectConfig;
            }
            return change?.type === "update-chain" && "chains" in effect
              ? ({
                  ...effect,
                  chains: effect.chains.map((chain) =>
                    chain.id === change.chainId
                      ? { ...chain, ...change.patch }
                      : chain
                  ),
                } as EffectConfig)
              : effect;
          });
        },
        treeNow: () => tree,
        deckId: "deck-a",
        tree,
      });
      const knobs = actions.filter(
        (action) => action.type === "continuous" && !action.retired
      );
      for (const { dispatch, knob, targetId } of knobs) {
        dispatch(0.3);
        const travel = knob?.mapping.x(knob.now() ?? Number.NaN);
        expect([targetId, travel?.toFixed(9)]).toEqual([
          targetId,
          "0.300000000",
        ]);
      }
    }
  });

  test("a frequency knob spreads by ratio, as its knob does", () => {
    expect(patchFor("midBellFrequency", 0.5).midBellFrequency).toBeCloseTo(
      Math.sqrt(20 * 20_000),
      6
    );
    expect(patchFor("midBellFrequency", 0).midBellFrequency).toBe(20);
    expect(patchFor("midBellFrequency", 1).midBellFrequency).toBe(20_000);
  });

  test("other knobs stay linear, and a value past 0..1 stays in range", () => {
    expect(patchFor("midBellGain", 0.5).midBellGain).toBeCloseTo(0, 6);
    expect(patchFor("midBellGain", 1.5).midBellGain).toBe(40);
    expect(patchFor("midBellFrequency", -0.5).midBellFrequency).toBe(20);
  });

  test("a mapping saved on Distortion's Amount turns the level down with the drive", () => {
    const shaper = createDefaultEffectConfig("waveshaper", "dist", 0);
    const half = patchFor("amount", 0.5, shaper);
    const full = patchFor("amount", 1, shaper);
    expect(full.deviceInputGain).toBeCloseTo(20 * Math.log10(50), 6);
    expect(full.deviceOutputGain).toBeCloseTo(-10 * Math.log10(50), 6);
    expect(half.deviceInputGain).toBeCloseTo(20 * Math.log10(13.25), 6);
    expect(half.deviceOutputGain).toBeCloseTo(-10 * Math.log10(13.25), 6);
    expect(patchFor("amount", 0, shaper).mix).toBe(0);
    // A mapping's transform can reach past 0..1.
    expect(patchFor("amount", 1.5, shaper)).toEqual(full);
    expect(patchFor("amount", -0.5, shaper).mix).toBe(0);
  });
});
