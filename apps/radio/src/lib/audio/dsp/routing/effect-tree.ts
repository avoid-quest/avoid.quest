import {
  audibleSidechainIds,
  effectFieldsAreStructural as openDawFieldsAreStructural,
  isCoupledParameter as isOpenDawCoupledParameter,
  isEffectContainer,
  selectOfficialEffects,
} from "@avoid.quest/media/opendaw";
import type {
  EffectConfig as OpenDawOnlyEffectConfig,
  OpenDawEffectParamTarget,
} from "@avoid.quest/media/opendaw";

import type {
  EffectConfig,
  RadioExternalEffectConfig,
} from "../effects/types.js";

/** `effect` as openDAW's runtime takes it, Radio's own effects dropped; undefined for one of them. */
export function officialEffectConfig(
  effect: EffectConfig
): OpenDawOnlyEffectConfig | undefined {
  return selectOfficialEffects([effect])[0];
}

export const effectFieldsAreStructural: (
  before: EffectConfig,
  after: EffectConfig
) => boolean = openDawFieldsAreStructural<RadioExternalEffectConfig>;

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
