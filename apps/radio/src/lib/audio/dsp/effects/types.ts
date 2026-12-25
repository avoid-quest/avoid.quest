/** The effects of kit's openDAW catalog, as Radio stores and plays them. */

import type {
  EffectChainConfig as KitEffectChainConfig,
  EffectConfig as KitEffectConfig,
  FrequencySplitConfig as KitFrequencySplitConfig,
  FxCompositeConfig as KitFxCompositeConfig,
  OpenDawEffectType,
  StereoSplitConfig as KitStereoSplitConfig,
} from "@avoid.quest/media/opendaw";

export {
  AUTOTUNE_KEYS,
  AUTOTUNE_SCALES,
  isOpenDawEffectType as isEffectType,
  OPENDAW_DELAY_FRACTIONS,
  OPENDAW_EFFECT_TYPES as EFFECT_TYPES,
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
  OpenDawEffectType as EffectType,
  OpenDawTidalFraction,
  OpenDawWaveshaperEquation,
  PitchShifterConfig,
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

/** The effects that can listen to another sound: openDAW has a key input for no other. */
export const SIDECHAIN_EFFECT_TYPES = [
  "compressor",
  "gate",
  "vocoder",
] as const satisfies readonly OpenDawEffectType[];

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
