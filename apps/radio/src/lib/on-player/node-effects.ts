import type { EffectsHost, Insert, MixEffect } from "@avoid.quest/media/player";
import { Effect } from "effect";

import { settleGain } from "@/lib/audio/routing/sends";
import { createSplitStage } from "@/lib/audio/routing/split-stage";
import type { SplitEffect, SplitStage } from "@/lib/audio/routing/split-stage";

/** The part of the sound that one port of a Split carries. */
export interface SplitEffectPart extends MixEffect {
  readonly type: "nodeSplit";
  readonly split: SplitEffect;
  readonly port: number;
}

/** A cable with a gain for each side, as openDAW balances the branches of a Split. */
export interface CableEffect extends MixEffect {
  readonly type: "nodeCable";
  readonly left: number;
  readonly right: number;
}

const isSplit = (effect: MixEffect): effect is SplitEffectPart =>
  effect.type === "nodeSplit";
const isCable = (effect: MixEffect): effect is CableEffect =>
  effect.type === "nodeCable";

/** What the cables of a patch do that no other host does. A channel has one of these at most. */
export const nodeEffects: EffectsHost = {
  controls: (effect) => (isSplit(effect) || isCable(effect) ? {} : undefined),
  open: ({ context, onChange }) =>
    Effect.succeed({
      insert: Effect.gen(function* () {
        const input = context.createGain();
        input.channelCountMode = "explicit";
        const output = context.createGain();
        const left = context.createGain();
        const right = context.createGain();
        let stage: SplitStage | undefined;
        let has: "nodeCable" | "nodeSplit" | undefined;

        const setCable = (effect: CableEffect): void => {
          if (has === "nodeCable") {
            settleGain(left, effect.left);
            settleGain(right, effect.right);
            return;
          }
          const sides = context.createChannelSplitter(2);
          const both = context.createChannelMerger(2);
          left.gain.value = effect.left;
          right.gain.value = effect.right;
          input.connect(sides);
          sides.connect(left, 0).connect(both, 0, 0);
          sides.connect(right, 1).connect(both, 0, 1);
          both.connect(output);
        };
        const setSplit = ({ port, split }: SplitEffectPart): void => {
          const wanted = { cabled: [port], effect: split };
          if (stage) {
            stage.update(wanted);
            return;
          }
          stage = createSplitStage(context, wanted);
          input.connect(stage.input);
          stage.port(port)?.connect(output);
        };

        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            stage?.dispose();
            input.disconnect();
            output.disconnect();
          })
        );
        const insert: Insert = {
          input,
          output,
          set: ({ effects }) => {
            const [effect] = effects;
            if (!effect) {
              return;
            }
            if (isSplit(effect)) {
              setSplit(effect);
            } else if (isCable(effect)) {
              setCable(effect);
            }
            if (has === undefined) {
              has = isSplit(effect) ? "nodeSplit" : "nodeCable";
              onChange();
            }
          },
          status: () => (has ? "running" : "off"),
        };
        return insert;
      }),
    }),
};
