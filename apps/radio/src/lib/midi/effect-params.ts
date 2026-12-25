import { isEffectContainer } from "@avoid.quest/media/opendaw";

import { oldKnob } from "@/lib/audio/dsp/effects/old-names";
import type { EffectConfig } from "@/lib/audio/dsp/effects/types";

import type { MidiAction } from "./types";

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

/** Where the mappings of a knob were saved while kit had a name of its own for it. */
export function formerTarget(
  prefix: string,
  type: string,
  key: string
): Pick<MidiAction, "formerly"> {
  const old = oldKnob(type, key);
  return old === undefined ? {} : { formerly: `${prefix}:${old}` };
}
