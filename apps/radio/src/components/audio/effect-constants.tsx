import {
  ClockIcon,
  FilterIcon,
  FireExtinguisherIcon,
  GaugeIcon,
  RadioIcon,
  WavesIcon,
  ZapIcon,
} from "lucide-react";

import type { EffectType } from "@/lib/audio";

export const EFFECT_ICONS: Record<EffectType, typeof FilterIcon> = {
  autotune: RadioIcon,
  cheapReverb: WavesIcon,
  compressor: FireExtinguisherIcon,
  crusher: ZapIcon,
  delay: ClockIcon,
  distortion: ZapIcon,
  fold: ZapIcon,
  frequencySplit: FilterIcon,
  fxComposite: FilterIcon,
  gate: FireExtinguisherIcon,
  limiter: GaugeIcon,
  maximizer: GaugeIcon,
  neuralAmp: ZapIcon,
  pitchShifter: RadioIcon,
  plateReverb: WavesIcon,
  revamp: FilterIcon,
  stereoSplit: RadioIcon,
  stereoTool: RadioIcon,
  tidal: WavesIcon,
  vocoder: RadioIcon,
  waveshaper: ZapIcon,
  werkstatt: FilterIcon,
};
