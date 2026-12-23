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

/** Defaults and controls for the effects only the compatibility worklet runs. */
export const RADIO_EFFECT_DEFINITIONS: RadioEffectDefinitionMap = {
  distortion: {
    defaultConfig: {
      amount: 50,
      dryWet: 1,
      enabled: false,
      inputGain: 1,
      outputGain: 1,
      oversample: "2x",
      type: "distortion",
    },
    description: "Wave shaper distortion effect",
    name: "Distortion",
    params: [
      {
        formatKey: "percentage100",
        key: "amount",
        label: "Amount",
        max: 100,
        min: 0,
        step: 1,
        type: "slider",
      },
      {
        key: "oversample",
        label: "Oversample",
        options: [
          { label: "None", value: "none" },
          { label: "2x", value: "2x" },
          { label: "4x", value: "4x" },
        ],
        type: "select",
        valueType: "string",
      },
    ],
    type: "distortion",
  },
  limiter: {
    defaultConfig: {
      dryWet: 1,
      enabled: false,
      inputGain: 1,
      outputGain: 1,
      threshold: 0,
      type: "limiter",
    },
    description: "Transparent brick-wall limiter for output protection",
    name: "Limiter",
    params: [
      {
        children: [
          {
            formatKey: "db",
            key: "threshold",
            label: "Threshold",
            max: 0,
            min: -60,
            step: 0.1,
            type: "slider",
          },
        ],
        title: "Limiter",
        type: "group",
      },
    ],
    type: "limiter",
  },
  pitchShifter: {
    defaultConfig: {
      dryWet: 1,
      enabled: false,
      inputGain: 1,
      outputGain: 1,
      pitchFactor: 1,
      type: "pitchShifter",
    },
    description:
      "Speed-based pitch change (varispeed). Changes tempo proportionally with pitch.",
    name: "Pitch/Speed",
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
