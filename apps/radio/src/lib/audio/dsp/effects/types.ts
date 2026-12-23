/**
 * Radio's effect configs: kit's official openDAW effects plus the three
 * effects only Radio's compatibility worklet runs.
 */

import { OPENDAW_EFFECT_TYPES } from "@avoid.quest/media/opendaw";
import type {
  BaseEffectConfig,
  EffectChainConfig as KitEffectChainConfig,
  EffectConfig as KitEffectConfig,
  FrequencySplitConfig as KitFrequencySplitConfig,
  FxCompositeConfig as KitFxCompositeConfig,
  StereoSplitConfig as KitStereoSplitConfig,
} from "@avoid.quest/media/opendaw";

export {
  AUTOTUNE_KEYS,
  AUTOTUNE_SCALES,
  OPENDAW_DELAY_FRACTIONS,
  OPENDAW_EFFECT_TYPES,
  OPENDAW_TIDAL_FRACTIONS,
  OPENDAW_WAVESHAPER_EQUATIONS,
  TEMPO_DIVISIONS,
  WAVESHAPER_CURVES,
} from "@avoid.quest/media/opendaw";
export type {
  AutotuneConfig,
  AutotuneScale,
  BaseEffectConfig,
  CheapReverbConfig,
  CompressorConfig,
  CrusherConfig,
  DelayConfig,
  EffectSidechainConfig,
  FoldConfig,
  GateConfig,
  MaximizerConfig,
  NeuralAmpConfig,
  OpenDawDelayFraction,
  OpenDawEffectType,
  OpenDawTidalFraction,
  OpenDawWaveshaperEquation,
  PlateReverbConfig,
  RevampConfig,
  StereoToolConfig,
  TempoDivision,
  TidalConfig,
  VocoderConfig,
  VocoderModulatorSource,
  WaveshaperConfig,
  WaveshaperCurve,
  WerkstattConfig,
} from "@avoid.quest/media/opendaw";

export type FilterType =
  | "lowpass"
  | "highpass"
  | "bandpass"
  | "lowshelf"
  | "highshelf"
  | "peaking"
  | "notch"
  | "allpass";

/** Effects only Radio's compatibility worklet runs; openDAW never sees them. */
export const RADIO_EFFECT_TYPES = [
  "pitchShifter",
  "distortion",
  "limiter",
] as const;

export const EFFECT_TYPES = [
  ...OPENDAW_EFFECT_TYPES,
  ...RADIO_EFFECT_TYPES,
] as const;

export type EffectType = (typeof EFFECT_TYPES)[number];
export type RadioEffectType = (typeof RADIO_EFFECT_TYPES)[number];

const EFFECT_TYPE_SET: ReadonlySet<string> = new Set(EFFECT_TYPES);
const RADIO_EFFECT_TYPE_SET: ReadonlySet<string> = new Set(RADIO_EFFECT_TYPES);

/** Runtime type guard for EffectType, for store boundaries. */
export function isEffectType(value: unknown): value is EffectType {
  return typeof value === "string" && EFFECT_TYPE_SET.has(value);
}

export function isRadioEffectType(value: unknown): value is RadioEffectType {
  return typeof value === "string" && RADIO_EFFECT_TYPE_SET.has(value);
}

export interface PitchShifterConfig extends BaseEffectConfig {
  type: "pitchShifter";
  pitchFactor: number;
}

export interface DistortionConfig extends BaseEffectConfig {
  type: "distortion";
  amount: number;
  oversample: "none" | "2x" | "4x";
}

export interface LimiterConfig extends BaseEffectConfig {
  type: "limiter";
  /** dB, -60 to 0. */
  threshold: number;
}

/** Radio's own effects, as kit's openDAW catalog extends to them. */
export type RadioExternalEffectConfig =
  | PitchShifterConfig
  | DistortionConfig
  | LimiterConfig;

export type EffectConfig = KitEffectConfig<RadioExternalEffectConfig>;
export type EffectChainConfig = KitEffectChainConfig<EffectConfig>;
export type FxCompositeConfig = KitFxCompositeConfig<EffectConfig>;
export type StereoSplitConfig = KitStereoSplitConfig<EffectConfig>;
export type FrequencySplitConfig = KitFrequencySplitConfig<EffectConfig>;

/**
 * Stereo channel pair type (openDAW compatible)
 * @see StereoMatrix.Channels from @opendaw/lib-dsp
 */
export type StereoChannels = [Float32Array, Float32Array];

/**
 * Common interface for all effect processors
 *
 * Uses openDAW-compatible signature with stereo channel pairs.
 */
export type EffectProcessor = {
  process: (
    input: StereoChannels,
    output: StereoChannels,
    fromIndex: number,
    toIndex: number
  ) => void;
  setSidechainInput?: (input: StereoChannels | null) => void;
  setTempo?: (bpm: number) => void;
  reset: () => void;
};
