import {
  appendEffectToTree,
  findEffectInTree,
  isEffectContainer,
  normalizeEffectTree,
  removeEffectFromTree,
  reorderEffectTreeChain,
  updateEffectInTree,
} from "@avoid.quest/media/opendaw";

import type { EffectConfig } from "@/lib/audio/dsp/effects/types";

export type ChannelEffectsChange =
  | { type: "add"; effect: EffectConfig; chainId?: string }
  | { type: "update"; effectId: string; patch: Partial<EffectConfig> }
  | {
      type: "update-chain";
      effectId: string;
      chainId: string;
      patch: { gain?: number; pan?: number };
    }
  | { type: "remove"; effectId: string }
  | { type: "reorder"; effectIds: string[]; chainId?: string }
  | { type: "replace"; tree: readonly EffectConfig[] }
  | { type: "set-dry-wet"; value: number };

/** The tree with `change` made to it. A change of an effect that isn't there leaves it as it is. */
export function changeEffectTree(
  tree: EffectConfig[],
  change: Exclude<ChannelEffectsChange, { type: "set-dry-wet" }>
): EffectConfig[] {
  switch (change.type) {
    case "add": {
      return appendEffectToTree(tree, change.effect, change.chainId ?? null);
    }
    case "update": {
      return findEffectInTree(tree, change.effectId)
        ? normalizeEffectTree(
            updateEffectInTree(
              tree,
              change.effectId,
              (effect) => ({ ...effect, ...change.patch }) as EffectConfig
            )
          )
        : tree;
    }
    case "update-chain": {
      const effect = findEffectInTree(tree, change.effectId);
      if (!(effect && isEffectContainer(effect))) {
        return tree;
      }
      const { gain, pan } = change.patch;
      return normalizeEffectTree(
        updateEffectInTree(tree, change.effectId, () => ({
          ...effect,
          chains: effect.chains.map((chain) =>
            chain.id === change.chainId
              ? {
                  ...chain,
                  gain:
                    gain === undefined
                      ? chain.gain
                      : Math.max(0, Math.min(4, gain)),
                  pan:
                    pan === undefined
                      ? chain.pan
                      : Math.max(-1, Math.min(1, pan)),
                }
              : chain
          ),
        }))
      );
    }
    case "remove": {
      return removeEffectFromTree(tree, change.effectId);
    }
    case "reorder": {
      return reorderEffectTreeChain(
        tree,
        change.effectIds,
        change.chainId ?? null
      );
    }
    case "replace": {
      return normalizeEffectTree(change.tree);
    }
    default: {
      return change satisfies never;
    }
  }
}
