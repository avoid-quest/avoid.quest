/**
 * What a deck's effects offered to MIDI before the player had them: people have mappings saved on
 * these, and the player's have to move the same things to the same values.
 */

import {
  findEffectInTree,
  isEffectContainer,
  scaleMapping,
  sliderScale,
} from "@avoid.quest/media/opendaw";
import { ValueMapping } from "@opendaw/lib-std";

import { RETIRED_PARAMS } from "@/lib/audio/dsp/effects/retired-effects";
import {
  getEffectMidiParamDefs,
  getEffectSchema,
} from "@/lib/audio/dsp/effects/schema";
import type { EffectConfig } from "@/lib/audio/dsp/effects/types";
import type { ChannelEffectsChange } from "@/lib/channel-effects";
import type { DeckId } from "@/lib/dj-deck";

import { findChain, readNumber } from "./effect-params";
import type { MidiAction, MidiTargetId } from "./types";

export type EffectChangeFactory = (
  tree: readonly EffectConfig[]
) => ChannelEffectsChange | null;

type EffectActionOptions = {
  change: (factory: EffectChangeFactory, coalesceKey?: MidiTargetId) => void;
  /** The effects as they are when a knob moves: `tree` with other values. */
  treeNow?: () => readonly EffectConfig[];
  deckId: DeckId;
  tree: readonly EffectConfig[];
};

function collectActions(
  effect: EffectConfig,
  targetPrefix: string,
  group: string,
  change: EffectActionOptions["change"],
  treeNow: () => readonly EffectConfig[]
): MidiAction[] {
  const effectNow = () => findEffectInTree(treeNow(), effect.id);
  const schema = getEffectSchema(effect.type);
  if (!schema) {
    return [];
  }
  const actions: MidiAction[] = [
    {
      dispatch: () =>
        change((tree) => {
          const current = findEffectInTree(tree, effect.id);
          return current
            ? {
                effectId: effect.id,
                patch: { enabled: !current.enabled },
                type: "update",
              }
            : null;
        }),
      group,
      label: `${schema.name} - Enabled`,
      targetId: `${targetPrefix}:enabled`,
      type: "button",
    },
  ];

  for (const param of getEffectMidiParamDefs(effect.type)) {
    const targetId = `${targetPrefix}:${param.key}`;
    const mapping = scaleMapping(param.min, param.max, sliderScale(param));
    actions.push({
      dispatch: (value) =>
        change(
          () => ({
            effectId: effect.id,
            patch: { [param.key]: mapping.y(value) },
            type: "update",
          }),
          targetId
        ),
      group,
      knob: { mapping, now: () => readNumber(effectNow(), param.key) },
      label: `${schema.name} - ${param.label}`,
      range: { max: param.max, min: param.min, step: param.step },
      targetId,
      type: "continuous",
    });
  }

  const retired = RETIRED_PARAMS[effect.type];
  if (retired) {
    const { key, label, max, min, patch } = retired;
    const targetId = `${targetPrefix}:${key}`;
    const mapping = ValueMapping.linear(min, max);
    actions.push({
      dispatch: (value) =>
        change(
          () => ({
            effectId: effect.id,
            patch: patch(mapping.y(value)),
            type: "update",
          }),
          targetId
        ),
      group,
      label: `${schema.name} - ${label}`,
      retired: true,
      targetId,
      type: "continuous",
    });
  }

  if (!isEffectContainer(effect)) {
    return actions;
  }
  for (const chain of effect.chains) {
    const chainPrefix = `${targetPrefix}:chain:${chain.id}`;
    for (const [key, label, min, max, step] of [
      ["gain", "Gain", 0, 4, 0.01],
      ["pan", "Pan", -1, 1, 0.01],
    ] as const) {
      const targetId = `${chainPrefix}:${key}`;
      const mapping = ValueMapping.linear(min, max);
      actions.push({
        dispatch: (value) =>
          change(
            () => ({
              chainId: chain.id,
              effectId: effect.id,
              patch: { [key]: mapping.y(value) },
              type: "update-chain",
            }),
            targetId
          ),
        group,
        knob: {
          mapping,
          now: () => readNumber(findChain(effectNow(), chain.id), key),
        },
        label: `${schema.name} - ${chain.name} ${label}`,
        range: { max, min, step },
        targetId,
        type: "continuous",
      });
    }
    for (const child of chain.effects) {
      actions.push(
        ...collectActions(
          child,
          `${chainPrefix}:effect:${child.id}`,
          group,
          change,
          treeNow
        )
      );
    }
  }
  return actions;
}

export function createEffectMidiActions({
  change,
  deckId,
  tree,
  treeNow = () => tree,
}: EffectActionOptions): MidiAction[] {
  return tree.flatMap((effect) =>
    collectActions(
      effect,
      `${deckId}:effect:${effect.id}`,
      `${deckId}-effects`,
      change,
      treeNow
    )
  );
}
