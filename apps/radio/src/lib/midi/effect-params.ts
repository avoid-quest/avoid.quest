import { isEffectContainer } from "@avoid.quest/media/opendaw";

import type { EffectConfig } from "@/lib/audio/dsp/effects/types";

export function readNumber(
  owner: object | null | undefined,
  key: string
): number | undefined {
  const value: unknown = owner ? Reflect.get(owner, key) : undefined;
  return typeof value === "number" ? value : undefined;
}

export const findChain = (
  effect: EffectConfig | null | undefined,
  chainId: string
) =>
  effect && isEffectContainer(effect)
    ? effect.chains.find(({ id }) => id === chainId)
    : undefined;
