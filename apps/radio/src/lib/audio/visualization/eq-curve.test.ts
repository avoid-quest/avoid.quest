import { describe, expect, test } from "bun:test";

import { describeEffect, effect } from "@avoid.quest/media/opendaw";

import type { EffectConfig } from "../dsp/effects/types";
import { computeEQCurve } from "./eq-curve";

const SAMPLE_RATE = 48_000;
const slopes = describeEffect("Revamp").parameters.find(
  ({ key }) => key === "highPass.order"
);
const options = slopes?.kind === "choice" ? slopes.options : [];
const OFF = Object.fromEntries(
  [
    "highBell",
    "highPass",
    "highShelf",
    "lowBell",
    "lowPass",
    "lowShelf",
    "midBell",
  ].map((band) => [`${band}.enabled`, false])
);

const revampConfig = (overrides: object): EffectConfig => ({
  ...effect("Revamp", "eq", OFF),
  ...overrides,
});

const curveDbAt = (config: EffectConfig, frequency: number): number =>
  computeEQCurve(config, Float32Array.of(frequency), SAMPLE_RATE).totalDb[0] ??
  Number.NaN;

// What openDAW's 7-Band EQ did to a tone at 48 kHz, in dB, recorded in Chromium, Firefox and WebKit on
// 25 December 2026.
describe("EQ curve", () => {
  test("draws what openDAW does to a tone", () => {
    const config = revampConfig({
      "highPass.enabled": true,
      "highPass.frequency": 400,
      "highPass.order": 2,
      "highShelf.enabled": true,
      "highShelf.frequency": 8000,
      "highShelf.gain": -6,
      "midBell.enabled": true,
      "midBell.frequency": 1000,
      "midBell.gain": 9,
      "midBell.q": 2,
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
    expect(options).toHaveLength(heard.length);
    for (const { name, value } of options) {
      const slope = heard[Number(value)] ?? Number.NaN;
      const config = revampConfig({
        "highPass.enabled": true,
        "highPass.frequency": 4000,
        "highPass.order": value,
      });
      expect(curveDbAt(config, 2000) - curveDbAt(config, 1000)).toBeCloseTo(
        slope,
        1
      );
      expect(name).toBe(`${Math.round(slope)} dB`);
    }
  });
});
