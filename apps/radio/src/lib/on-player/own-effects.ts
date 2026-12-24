import { createInsertSwitch } from "@avoid.quest/media/effects";
import { audibleSidechainIds, openDaw } from "@avoid.quest/media/opendaw";
import type { EffectsHost, Insert } from "@avoid.quest/media/player";
import { Effect } from "effect";

import type { EffectConfig } from "@/lib/audio/dsp/effects/types";
import { workletUrl } from "@/lib/audio/dsp/worklet-url";
import { syncCompatibilityEffects } from "@/lib/audio/manager/compatibility-sync";
import { WorkletManager } from "@/lib/audio/playback/worklet-manager";

/** Each insert has a worklet of its own, with one sound in it. */
const SOUND = "insert";

type Status = ReturnType<Insert["status"]>;

/** How often the worklet's file didn't load. */
let misses = 0;
/** Chromium and Firefox never ask again for an address that failed on a context, so each try has another one. */
const addressNow = (): string => `${workletUrl}#${misses}`;

/**
 * Radio's own effect engine, for where openDAW can't run. It knows openDAW's effects, and plays them
 * less exactly.
 */
export const ownEffects: EffectsHost = {
  controls: openDaw.controls,
  open: ({ context, onChange, sound }) =>
    Effect.succeed({
      insert: Effect.gen(function* () {
        const input = context.createGain();
        const output = context.createGain();
        const lanes = createInsertSwitch(input, output, [SOUND]);
        let manager: WorkletManager | undefined;
        let status: Status = "off";
        let has: readonly EffectConfig[] = [];
        let wanted: Parameters<Insert["set"]>[0] = {
          effects: [],
          tempo: 120,
          wet: 1,
        };
        let key: AudioNode | undefined;
        let again: ReturnType<typeof setTimeout> | undefined;
        /** Since these effects were turned on. */
        let failures = 0;

        const become = (next: Status): void => {
          if (next !== status) {
            status = next;
            onChange();
          }
        };
        const listenTo = (node: AudioNode, next: AudioNode | undefined) => {
          if (next !== key) {
            key?.disconnect(node, 0, 1);
            next?.connect(node, 0, 1);
            key = next;
          }
        };
        const follow = (): void => {
          const node = manager?.node;
          if (!(manager && node) || status !== "running") {
            return;
          }
          // Every effect of a deck is one of openDAW's, whole: `mixOf` and the deck put them there.
          const effects = wanted.effects as readonly EffectConfig[];
          syncCompatibilityEffects(manager, SOUND, has, effects);
          has = effects;
          manager.setEffectsDryWet(SOUND, wanted.wet);
          manager.setTempo(SOUND, wanted.tempo);
          const [channel] = audibleSidechainIds(effects);
          listenTo(node, channel === undefined ? undefined : sound(channel));
        };
        const start = async (): Promise<void> => {
          const made = new WorkletManager(context, addressNow());
          manager = made;
          if (status !== "failed") {
            become("starting");
          }
          try {
            await made.init();
            if (manager !== made || !made.node || !made.outputNode) {
              // Turned off while it loaded: its worklet came only after `stop` had cleaned up.
              made.cleanup();
              return;
            }
            made.createStreamSource(SOUND);
            made.startSource(SOUND);
            lanes.connect(SOUND, made.node, made.outputNode);
            status = "running";
            follow();
            lanes.switchTo(SOUND);
            onChange();
          } catch {
            misses += 1;
            if (manager === made) {
              manager = undefined;
              failures += 1;
              // Longer each time, up to a minute.
              again = setTimeout(start, Math.min(60, 2 ** failures) * 1000);
              become("failed");
            }
          }
        };
        const stop = (): void => {
          const last = manager;
          manager = undefined;
          clearTimeout(again);
          failures = 0;
          has = [];
          if (last?.node) {
            listenTo(last.node, undefined);
          }
          become("off");
          lanes.switchTo("bypass", () => last?.cleanup());
        };

        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            clearTimeout(again);
            manager?.cleanup();
            manager = undefined;
            lanes.dispose();
            output.disconnect();
          })
        );
        return {
          input,
          output,
          set: (next) => {
            wanted = next;
            const isOn = next.effects.some(({ enabled }) => enabled);
            if (!isOn) {
              if (status !== "off") {
                stop();
              }
            } else if (manager) {
              follow();
            } else if (status !== "failed") {
              void start();
            }
          },
          status: () => status,
        } satisfies Insert;
      }),
    }),
};
