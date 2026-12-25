/**
 * Audio Module
 *
 * What a station and an effect are, for the rest of Radio. What plays them is
 * `on-player/`, on `createPlayer` of `@avoid.quest/media`.
 */

export type {
  EffectChainConfig,
  EffectConfig,
  EffectType,
} from "./dsp/effects/types.js";
export { useAudioDevices } from "./hooks/index.js";
export type { AudioDeviceInfo } from "./playback/audio-devices.js";
export type {
  AudioError,
  AudioErrorCode,
  ChannelSelection,
  FilterConfig,
  Radio,
} from "./playback/types.js";
