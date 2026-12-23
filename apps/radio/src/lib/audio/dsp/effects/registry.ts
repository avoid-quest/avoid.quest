/**
 * Effect Registry
 *
 * Radio's effect picker entries and fresh configs: kit's openDAW catalog
 * plus Radio's own effects.
 */

import {
  createDefaultEffectConfig as createOpenDawEffectConfig,
  isOpenDawEffectType,
} from "@avoid.quest/media/opendaw";

import {
  EFFECT_DEFINITIONS,
  RADIO_EFFECT_DEFINITIONS,
} from "./effect-definitions.js";
import type { EffectSchema } from "./effect-definitions.js";
import { EFFECT_TYPES, isEffectType, isRadioEffectType } from "./types.js";
import type { EffectConfig, EffectType } from "./types.js";

export type EffectMetadata = Readonly<
  Pick<EffectSchema, "type" | "name" | "description" | "defaultConfig">
> & {
  readonly family: "openDAW" | "radio";
};

export function getEffectMetadata(
  type: EffectType
): EffectMetadata | undefined {
  if (!isEffectType(type)) {
    return undefined;
  }
  const { defaultConfig, description, name } = EFFECT_DEFINITIONS[type];
  return {
    defaultConfig,
    description,
    family: isOpenDawEffectType(type) ? "openDAW" : "radio",
    name,
    type,
  };
}

/** Every effect in picker order: openDAW's, then Radio's own. */
export const AVAILABLE_EFFECTS: readonly EffectMetadata[] = EFFECT_TYPES.map(
  (type) => getEffectMetadata(type) as EffectMetadata
);

/** A fresh `type` effect with its defaults, at `order`. */
export function createDefaultEffectConfig<TType extends EffectType>(
  type: TType,
  id: string,
  order: number
): Extract<EffectConfig, { type: TType }> {
  if (isOpenDawEffectType(type)) {
    return createOpenDawEffectConfig(type, id, order) as Extract<
      EffectConfig,
      { type: TType }
    >;
  }
  const radioType: string = type;
  if (!isRadioEffectType(radioType)) {
    throw new Error(`Unknown effect type: ${type}`);
  }
  return {
    ...structuredClone(RADIO_EFFECT_DEFINITIONS[radioType].defaultConfig),
    id,
    order,
  } as Extract<EffectConfig, { type: TType }>;
}
