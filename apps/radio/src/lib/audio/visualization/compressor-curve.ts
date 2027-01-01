import { dbToGain, gainToDb } from "@opendaw/lib-dsp";
import { GainComputer } from "@opendaw/lib-dsp/ctagdrc";

import type { EffectConfig } from "../effects/types.js";
import { numberOf } from "../effects/values.js";

export function computeCompressorCurve(
  config: EffectConfig,
  inputDb: Float32Array
): Float32Array {
  const read = (key: string) => numberOf(config, key);
  const gainComputer = new GainComputer();
  gainComputer.setThreshold(read("threshold"));
  gainComputer.setRatio(read("ratio"));
  gainComputer.setKnee(read("knee"));
  const mix = read("mix");
  return inputDb.map((level) => {
    const driven = level + read("inputgain");
    const wet = driven + gainComputer.applyCompression(driven) + read("makeup");
    return gainToDb(mix * dbToGain(wet) + (1 - mix) * dbToGain(driven));
  });
}
