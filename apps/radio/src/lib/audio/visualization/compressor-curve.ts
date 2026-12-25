/**
 * Compressor Transfer Curve Calculator
 *
 * Computes the static input/output curve with openDAW's CTAG gain computer,
 * the same one the compressor runs. Auto makeup follows the programme's
 * average reduction over time rather than the input level, so it has no
 * place on a static curve.
 */

import { dbToGain, gainToDb } from "@opendaw/lib-dsp";
import { GainComputer } from "@opendaw/lib-dsp/ctagdrc";

import type { EffectConfig } from "../dsp/effects/types.js";
import { numberOf } from "../dsp/effects/values.js";

/**
 * Compute the compressor's output level for each input level.
 *
 * @param config - A Compressor: input gain, threshold, ratio, knee and makeup (dB) and the
 *   device's dry/wet mix
 * @param inputDb - Input levels in dB
 * @returns Output levels in dB
 */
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
