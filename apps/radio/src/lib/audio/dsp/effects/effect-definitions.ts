import {
  extractParamDefs,
  OPENDAW_EFFECT_DEFINITIONS,
  UNIVERSAL_EFFECT_PARAM_DEFS,
} from "@avoid.quest/media/opendaw";
import type {
  EffectDefinition,
  EffectParamDef,
  EffectDefinitionMap as OpenDawEffectDefinitionMap,
  SliderParamDef,
} from "@avoid.quest/media/opendaw";

import type {
  EffectType,
  RadioEffectType,
  RadioExternalEffectConfig,
} from "./types.js";

type RadioEffectDefinitionMap = {
  [TType in RadioEffectType]: EffectDefinition<
    Extract<RadioExternalEffectConfig, { type: TType }>
  >;
};

/** Defaults and controls for the effect only the compatibility worklet runs. */
export const RADIO_EFFECT_DEFINITIONS: RadioEffectDefinitionMap = {
  pitchShifter: {
    defaultConfig: {
      dryWet: 1,
      enabled: false,
      inputGain: 1,
      outputGain: 1,
      pitchFactor: 1,
      type: "pitchShifter",
    },
    description: "Moves the pitch and keeps the tempo",
    name: "Pitch Shifter",
    params: [
      {
        children: [
          {
            formatKey: "default",
            key: "pitchFactor",
            label: "Pitch Factor",
            max: 4,
            min: 0.25,
            step: 0.01,
            type: "slider",
          },
        ],
        title: "Pitch",
        type: "group",
      },
    ],
    type: "pitchShifter",
  },
};

type EffectDefinitionMap = OpenDawEffectDefinitionMap &
  RadioEffectDefinitionMap;
export type EffectSchema = EffectDefinitionMap[EffectType];

/** Every effect Radio offers: kit's openDAW catalog, then Radio's own. */
export const EFFECT_DEFINITIONS: EffectDefinitionMap = {
  ...OPENDAW_EFFECT_DEFINITIONS,
  ...RADIO_EFFECT_DEFINITIONS,
};

export function getEffectSchema(type: EffectType): EffectSchema {
  return EFFECT_DEFINITIONS[type];
}

export function getEffectDefaultConfig(
  type: EffectType
): EffectSchema["defaultConfig"] {
  return EFFECT_DEFINITIONS[type].defaultConfig;
}

export function getEffectParamDefs(type: EffectType): EffectParamDef[] {
  return extractParamDefs(EFFECT_DEFINITIONS[type].params);
}

function getEffectSliderParamDefs(type: EffectType): SliderParamDef[] {
  return getEffectParamDefs(type).filter(
    (param): param is SliderParamDef => param.type === "slider"
  );
}

/** Sliders a MIDI controller can bind, the universal mix and trims included. */
export function getEffectMidiParamDefs(type: EffectType): SliderParamDef[] {
  return [...getEffectSliderParamDefs(type), ...UNIVERSAL_EFFECT_PARAM_DEFS];
}
