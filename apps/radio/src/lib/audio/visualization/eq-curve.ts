import { BiquadCoeff, gainToDb } from "@opendaw/lib-dsp";

import type { EffectConfig } from "../effects/types.js";
import { numberOf } from "../effects/values.js";

const MIN_GAIN = 1e-10;

type EQBandResponse = {
  enabled: boolean;
  dbResponse: Float32Array;
};

export type EQCurveResult = {
  totalDb: Float32Array;
  bands: {
    highPass: EQBandResponse;
    lowShelf: EQBandResponse;
    lowBell: EQBandResponse;
    midBell: EQBandResponse;
    highBell: EQBandResponse;
    highShelf: EQBandResponse;
    lowPass: EQBandResponse;
  };
};

export function computeEQCurve(
  config: EffectConfig,
  frequencies: Float32Array,
  sampleRate = 48_000
): EQCurveResult {
  const normalized = frequencies.map((frequency) => frequency / sampleRate);
  const magnitude = new Float32Array(frequencies.length);
  const phase = new Float32Array(frequencies.length);

  const respond = (
    enabled: boolean,
    coeff: BiquadCoeff,
    order = 1
  ): EQBandResponse => {
    const dbResponse = new Float32Array(frequencies.length);
    if (enabled) {
      coeff.getFrequencyResponse(normalized, magnitude, phase);
      for (let i = 0; i < dbResponse.length; i += 1) {
        dbResponse[i] = order * gainToDb(Math.max(magnitude[i] ?? 0, MIN_GAIN));
      }
    }
    return { dbResponse, enabled };
  };

  const at = (band: string) => {
    const read = (field: string) => numberOf(config, `${band}.${field}`);
    return {
      enabled: Reflect.get(config, `${band}.enabled`) === true,
      frequency: read("frequency") / sampleRate,
      gain: read("gain"),
      order: read("order") + 1,
      q: read("q"),
    };
  };
  const bell = (band: string) => {
    const { enabled, frequency, gain, q } = at(band);
    return respond(
      enabled,
      new BiquadCoeff().setPeakingParams(frequency, q, gain)
    );
  };
  const highPass = at("highPass");
  const highShelf = at("highShelf");
  const lowPass = at("lowPass");
  const lowShelf = at("lowShelf");
  const bands: EQCurveResult["bands"] = {
    highBell: bell("highBell"),
    highPass: respond(
      highPass.enabled,
      new BiquadCoeff().setHighpassParams(highPass.frequency, highPass.q),
      highPass.order
    ),
    highShelf: respond(
      highShelf.enabled,
      new BiquadCoeff().setHighShelfParams(highShelf.frequency, highShelf.gain)
    ),
    lowBell: bell("lowBell"),
    lowPass: respond(
      lowPass.enabled,
      new BiquadCoeff().setLowpassParams(lowPass.frequency, lowPass.q),
      lowPass.order
    ),
    lowShelf: respond(
      lowShelf.enabled,
      new BiquadCoeff().setLowShelfParams(lowShelf.frequency, lowShelf.gain)
    ),
    midBell: bell("midBell"),
  };

  const totalDb = new Float32Array(frequencies.length);
  for (const band of Object.values(bands)) {
    if (band.enabled) {
      for (let i = 0; i < totalDb.length; i += 1) {
        totalDb[i] = (totalDb[i] ?? 0) + (band.dbResponse[i] ?? 0);
      }
    }
  }

  return { bands, totalDb };
}
