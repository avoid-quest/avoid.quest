/** Kit's effect catalog and the lookups its controls read. */

export {
  EFFECT_DEFINITIONS,
  getEffectDefaultConfig,
  getEffectMidiParamDefs,
  getEffectParamDefs,
  getEffectSchema,
} from "./effect-definitions.js";
export type { EffectSchema } from "./effect-definitions.js";
export {
  parseSelectValue,
  UNIVERSAL_EFFECT_PARAM_DEFS,
} from "@avoid.quest/media/opendaw";
export type {
  CheckboxParamDef,
  EffectParamDef,
  GroupParamDef,
  ParamDef,
  SelectParamDef,
  SliderParamDef,
  TextParamDef,
} from "@avoid.quest/media/opendaw";
