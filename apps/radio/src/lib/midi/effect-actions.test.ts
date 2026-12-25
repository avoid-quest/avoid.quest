import { describe, expect, test } from "bun:test";

import {
  isEffectContainer,
  knobsOf,
  OPENDAW_EFFECTS,
} from "@avoid.quest/media/opendaw";

import { offEffect } from "@/lib/audio/dsp/effects/effects.fixture";
import type { EffectConfig } from "@/lib/audio/dsp/effects/types";
import type { ChannelEffectsChange } from "@/lib/channel-effects";

import { createEffectMidiActions } from "./effect-actions.fixture";
import type { EffectChangeFactory } from "./effect-actions.fixture";

const eq = offEffect("Revamp", "eq", 0);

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
    for (const { type } of OPENDAW_EFFECTS) {
      let tree: EffectConfig[] = [offEffect(type, "x", 0)];
      const actions = createEffectMidiActions({
        change: (factory) => {
          const change = factory(tree);
          tree = tree.map((effect) => {
            if (change?.type === "update") {
              return { ...effect, ...change.patch } as EffectConfig;
            }
            return change?.type === "update-chain" && isEffectContainer(effect)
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
      for (const { dispatch, knob, range, targetId } of knobs) {
        const read = () => knob?.mapping.x(knob.now() ?? Number.NaN) ?? -1;
        dispatch(0.3);
        const travel = read();
        // A knob of whole numbers takes the nearest.
        const near = knobsOf(type).some(
          ({ key, mapping }) =>
            targetId.endsWith(`:${key}`) && !mapping.floating()
        )
          ? 0.5 / ((range?.max ?? 0) - (range?.min ?? 0))
          : 0;
        expect([targetId, Math.abs(travel - 0.3) < near + 1e-9]).toEqual([
          targetId,
          true,
        ]);
        dispatch(travel);
        expect(read()).toBeCloseTo(travel, 9);
      }
    }
  });

  test("a frequency knob spreads by ratio, as its knob does", () => {
    expect(patchFor("midBell.frequency", 0.5)["midBell.frequency"]).toBeCloseTo(
      Math.sqrt(20 * 20_000),
      6
    );
    expect(patchFor("midBell.frequency", 0)["midBell.frequency"]).toBe(20);
    expect(patchFor("midBell.frequency", 1)["midBell.frequency"]).toBe(20_000);
  });

  test("other knobs stay linear, and a value past 0..1 stays in range", () => {
    expect(patchFor("midBell.gain", 0.5)["midBell.gain"]).toBeCloseTo(0, 6);
    expect(patchFor("midBell.gain", 1.5)["midBell.gain"]).toBe(24);
    expect(patchFor("midBell.frequency", -0.5)["midBell.frequency"]).toBe(20);
  });

  test("a mapping saved on Distortion's Amount turns the level down with the drive", () => {
    const shaper = offEffect("Waveshaper", "dist", 0);
    const half = patchFor("amount", 0.5, shaper);
    const full = patchFor("amount", 1, shaper);
    expect(full["device.inputGain"]).toBeCloseTo(20 * Math.log10(50), 6);
    expect(full["device.outputGain"]).toBeCloseTo(-10 * Math.log10(50), 6);
    expect(half["device.inputGain"]).toBeCloseTo(20 * Math.log10(13.25), 6);
    expect(half["device.outputGain"]).toBeCloseTo(-10 * Math.log10(13.25), 6);
    expect(patchFor("amount", 0, shaper).mix).toBe(0);
    // A mapping's transform can reach past 0..1.
    expect(patchFor("amount", 1.5, shaper)).toEqual(full);
    expect(patchFor("amount", -0.5, shaper).mix).toBe(0);
  });
});
