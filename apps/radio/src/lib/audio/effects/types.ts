/** openDAW's effects, as Radio stores and plays them. */

import type {
  EffectChainConfig as KitEffectChainConfig,
  EffectConfig as KitEffectConfig,
} from "@avoid.quest/media/opendaw";
import { OPENDAW_EFFECTS } from "@avoid.quest/media/opendaw";

export type {
  FrequencySplitConfig,
  OpenDawEffectType as EffectType,
} from "@avoid.quest/media/opendaw";

/** All that openDAW has, in the order that the pickers list them. */
export const EFFECT_TYPES = OPENDAW_EFFECTS.map(({ type }) => type);

export type FilterType =
  | "lowpass"
  | "highpass"
  | "bandpass"
  | "lowshelf"
  | "highshelf"
  | "peaking"
  | "notch"
  | "allpass";

export type EffectConfig = KitEffectConfig;
export type EffectChainConfig = KitEffectChainConfig<EffectConfig>;
