/**
 * Audio Module
 *
 * What a station and an effect are, for the rest of Radio. What plays them is
 * `on-player/`, on `createPlayer` of `@avoid.quest/media`.
 */

export {
  AVAILABLE_EFFECTS,
  createDefaultEffectConfig,
  getEffectMetadata,
} from "./dsp/effects/registry.js";
export type {
  CompressorConfig,
  EffectChainConfig,
  EffectConfig,
  EffectType,
  FrequencySplitConfig,
  RevampConfig,
} from "./dsp/effects/types.js";
export { useAudioDevices } from "./hooks/index.js";
export type { AudioDeviceInfo } from "./playback/audio-devices.js";
export type {
  AudioError,
  AudioErrorCode,
  AudioState,
  ChannelSelection,
  FilterConfig,
  Radio,
} from "./playback/types.js";
