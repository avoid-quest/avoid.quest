import type { EffectConfig } from "../dsp/effects/types.js";
import { withCompatibilityKey } from "../dsp/routing/effect-tree.js";
import type { WorkletManager } from "../playback/worklet-manager.js";
import { convertEffectConfig } from "./audio-manager-effects.js";

/** Tells Radio's own effect engine what is new between two trees of one sound. */
export function syncCompatibilityEffects(
  manager: Pick<
    WorkletManager,
    "addEffect" | "removeEffect" | "reorderEffects" | "updateEffect"
  >,
  soundId: string,
  previousTree: readonly EffectConfig[],
  nextTree: readonly EffectConfig[]
): void {
  const previous = withCompatibilityKey(previousTree);
  const next = withCompatibilityKey(nextTree);
  const previousById = new Map(previous.map((effect) => [effect.id, effect]));
  const nextById = new Map(next.map((effect) => [effect.id, effect]));

  for (const effect of previous) {
    const replacement = nextById.get(effect.id);
    if (!replacement || replacement.type !== effect.type) {
      manager.removeEffect(soundId, effect.id);
    }
  }
  for (const effect of next) {
    const existing = previousById.get(effect.id);
    if (!existing || existing.type !== effect.type) {
      manager.addEffect(
        soundId,
        effect.id,
        effect.type,
        convertEffectConfig(effect),
        effect.order
      );
    } else if (JSON.stringify(existing) !== JSON.stringify(effect)) {
      manager.updateEffect(soundId, effect.id, convertEffectConfig(effect));
    }
  }
  manager.reorderEffects(
    soundId,
    next.map((effect) => effect.id)
  );
}
