/**
 * Radio's effect catalog (kit's openDAW definitions plus Radio's own), the
 * lookups its controls read, and conversion for the compatibility worklet.
 */

export {
  EFFECT_DEFINITIONS,
  getEffectDefaultConfig,
  getEffectMidiParamDefs,
  getEffectParamDefs,
  getEffectSchema,
} from "./effect-definitions.js";
export type { EffectSchema } from "./effect-definitions.js";
export {
  convertEffectConfigToEngine,
  convertPartialEffectConfigToEngine,
} from "./engine-conversion.js";
export type { EngineEffectConfig } from "./engine-conversion.js";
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
