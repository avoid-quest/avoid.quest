import { describe, expect, test } from "bun:test";

import { createDefaultEffectConfig } from "../dsp/effects/registry";
import { getEffectParamDefs } from "../dsp/effects/schema";
import type { RevampConfig } from "../dsp/effects/types";
import { computeEQCurve } from "./eq-curve";

const SAMPLE_RATE = 48_000;
const highPassOrder = getEffectParamDefs("revamp").find(
  (param) => param.key === "highPassOrder"
);
const orderOptions =
  highPassOrder?.type === "select" ? highPassOrder.options : [];

const revampConfig = (overrides: Partial<RevampConfig>): RevampConfig => ({
  ...createDefaultEffectConfig("revamp", "eq", 0),
  highBellEnabled: false,
  highPassEnabled: false,
  highShelfEnabled: false,
  lowBellEnabled: false,
  lowPassEnabled: false,
  lowShelfEnabled: false,
  midBellEnabled: false,
  ...overrides,
});

const curveDbAt = (config: RevampConfig, frequency: number): number =>
  computeEQCurve(config, Float32Array.of(frequency), SAMPLE_RATE).totalDb[0] ??
  Number.NaN;

// What openDAW's 7-Band EQ did to a tone at 48 kHz, in dB, recorded in Chromium, Firefox and WebKit on
// 25 December 2026.
describe("EQ curve", () => {
  test("draws what openDAW does to a tone", () => {
    const config = revampConfig({
      highPassEnabled: true,
      highPassFrequency: 400,
      highPassOrder: 3,
      highShelfEnabled: true,
      highShelfFrequency: 8000,
      highShelfGain: -6,
      midBellEnabled: true,
      midBellFrequency: 1000,
      midBellGain: 9,
      midBellQ: 2,
    });
    for (const [frequency, heardDb] of [
      [150, -51.32],
      [400, -8.48],
      [1000, 8.67],
      [3000, 0.25],
      [12_000, -5.35],
    ] as const) {
      expect(curveDbAt(config, frequency)).toBeCloseTo(heardDb, 1);
    }
  });

  test("labels each pass filter slope with the slope that openDAW gives", () => {
    const heard = [11.89, 23.77, 35.66, 47.54];
    expect(orderOptions).toHaveLength(heard.length);
    for (const option of orderOptions) {
      const order = Number(option.value);
      const slope = heard[order - 1] ?? Number.NaN;
      const config = revampConfig({
        highPassEnabled: true,
        highPassFrequency: 4000,
        highPassOrder: order,
      });
      expect(curveDbAt(config, 2000) - curveDbAt(config, 1000)).toBeCloseTo(
        slope,
        1
      );
      expect(option.label).toBe(`${Math.round(slope)} dB/oct`);
    }
  });
});
