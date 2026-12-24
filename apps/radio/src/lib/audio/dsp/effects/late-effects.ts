import { PitchShifter } from "@avoid.quest/media/effects";

import { AutotuneEffect } from "./stock-effects-autotune.js";
import type { EffectProcessor } from "./types.js";

/**
 * Sets the levels of an effect that comes out late, which mixes in the dry
 * sound itself, as late; false for any other, whose caller mixes it.
 */
export function mixesItself(
  processor: EffectProcessor,
  { dryWet, inputGain }: { dryWet: number; inputGain: number }
): boolean {
  const shifter =
    processor instanceof AutotuneEffect ? processor.shifter : processor;
  if (!(shifter instanceof PitchShifter)) {
    return false;
  }
  shifter.dry = 1 - dryWet;
  shifter.wet = dryWet * inputGain;
  return true;
}
