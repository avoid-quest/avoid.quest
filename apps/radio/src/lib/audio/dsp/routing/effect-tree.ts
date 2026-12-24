import {
  audibleSidechainIds,
  isCoupledParameter as isOpenDawCoupledParameter,
  isEffectContainer,
} from "@avoid.quest/media/opendaw";
import type { OpenDawEffectParamTarget } from "@avoid.quest/media/opendaw";

import type { EffectConfig } from "../effects/types.js";

export { effectFieldsAreStructural } from "@avoid.quest/media/opendaw";

export function isCoupledParameter(
  effect: EffectConfig,
  target: OpenDawEffectParamTarget
): boolean {
  return isOpenDawCoupledParameter({ config: effect }, target);
}

/**
 * The tree as the compatibility engine can key it, from one key: an effect
 * keyed from any other detects on its own input. Every effect says whether
 * it listens, so a processor that listened stops.
 */
export function withCompatibilityKey(
  effects: readonly EffectConfig[]
): EffectConfig[] {
  const [key] = audibleSidechainIds(effects);
  const visit = (current: readonly EffectConfig[]): EffectConfig[] =>
    current.map((effect): EffectConfig => {
      const next: EffectConfig =
        key !== undefined && effect.sidechain?.channelId === key
          ? effect
          : { ...effect, sidechain: undefined };
      return isEffectContainer(next)
        ? {
            ...next,
            chains: next.chains.map((chain) => ({
              ...chain,
              effects: visit(chain.effects),
            })),
          }
        : next;
    });
  return visit(effects);
}
