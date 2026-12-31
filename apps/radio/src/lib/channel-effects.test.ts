import { describe, expect, test } from "bun:test";

import { isEffectContainer } from "@avoid.quest/media/opendaw";

import type { EffectConfig } from "@/lib/audio";
import { offEffect } from "@/lib/audio/effects/effects.fixture";

import { changeEffectTree } from "./channel-effects";
import type { ChannelEffectsChange } from "./channel-effects";

type Change = Parameters<typeof changeEffectTree>[1];
const changed = (...changes: readonly Change[]): EffectConfig[] => {
  let tree: EffectConfig[] = [];
  for (const change of changes) {
    tree = changeEffectTree(tree, change);
  }
  return tree;
};
const add = (
  type: "Delay" | "Maximizer",
  chainId?: string
): Extract<ChannelEffectsChange, { type: "add" }> => ({
  ...(chainId ? { chainId } : {}),
  effect: offEffect(type, type, 99),
  type: "add",
});
const container = () => {
  const root = offEffect("AudioEffectComposite", "root");
  const chainId = root.chains[0]?.id ?? "";
  return { chainId, root: { effect: root, type: "add" } as const };
};
const firstChain = ([root]: EffectConfig[]) =>
  root && isEffectContainer(root) ? root.chains[0] : undefined;

describe("the effects of a deck", () => {
  test("come at the end, and are numbered as they stand", () => {
    const tree = changed(add("Delay"), add("Maximizer"));
    expect(tree.map(({ id, order }) => [id, order])).toEqual([
      ["Delay", 0],
      ["Maximizer", 1],
    ]);
  });

  test("change, move and go inside a container too", () => {
    const { chainId, root } = container();
    const inside = [root, add("Delay", chainId), add("Maximizer", chainId)];
    const moved = changed(
      ...inside,
      { effectId: "Delay", patch: { enabled: false }, type: "update" },
      { chainId, effectIds: ["Maximizer", "Delay"], type: "reorder" }
    );
    expect(moved).toMatchObject([{ id: "root", order: 0 }]);
    expect(firstChain(moved)?.effects).toMatchObject([
      { id: "Maximizer", order: 0 },
      { enabled: false, id: "Delay", order: 1 },
    ]);
    const left = changeEffectTree(moved, { effectId: "Delay", type: "remove" });
    expect(firstChain(left)?.effects.map(({ id }) => id)).toEqual([
      "Maximizer",
    ]);
  });

  test("a branch keeps its gain and pan within what it can play", () => {
    const { chainId, root } = container();
    const set = (gain: number, pan: number) =>
      firstChain(
        changed(root, {
          chainId,
          effectId: "root",
          patch: { gain, pan },
          type: "update-chain",
        })
      );
    expect(set(1.5, -0.25)).toMatchObject({ gain: 1.5, pan: -0.25 });
    expect(set(9, -3)).toMatchObject({ gain: 4, pan: -1 });
  });

  test("a change of one that isn't there leaves all as it is", () => {
    const tree = changed(add("Delay"));
    const { chainId } = container();
    for (const change of [
      { effectId: "gone", patch: { enabled: false }, type: "update" },
      { chainId, effectId: "Delay", patch: { gain: 2 }, type: "update-chain" },
    ] as const) {
      expect(changeEffectTree(tree, change)).toBe(tree);
    }
  });
});
