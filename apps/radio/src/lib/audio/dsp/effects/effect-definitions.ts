import { getEffectDefinition } from "@avoid.quest/media/opendaw";
import type { OpenDawEffectDefinition } from "@avoid.quest/media/opendaw";

import type { EffectType } from "./types.js";

export {
  getEffectDefinition as getEffectSchema,
  getEffectMidiParamDefs,
  getEffectParamDefs,
  OPENDAW_EFFECT_DEFINITIONS as EFFECT_DEFINITIONS,
} from "@avoid.quest/media/opendaw";
export type { OpenDawEffectDefinition as EffectSchema } from "@avoid.quest/media/opendaw";

export function getEffectDefaultConfig(
  type: EffectType
): OpenDawEffectDefinition["defaultConfig"] {
  return getEffectDefinition(type).defaultConfig;
}
