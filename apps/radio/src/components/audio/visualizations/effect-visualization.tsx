/** The curve of an effect whose settings have one: only Radio draws these. */

import type { EffectConfig } from "@/lib/audio";

import { CompressorCanvas } from "./compressor-canvas";
import { EQCanvas } from "./eq-canvas";

type EffectVisualizationProps = {
  effect: EffectConfig;
  className?: string;
};

export function EffectVisualization({
  effect,
  className,
}: EffectVisualizationProps) {
  switch (effect.type) {
    case "Revamp": {
      return <EQCanvas className={className} config={effect} />;
    }
    case "Compressor": {
      return <CompressorCanvas className={className} config={effect} />;
    }
    default: {
      return null;
    }
  }
}
