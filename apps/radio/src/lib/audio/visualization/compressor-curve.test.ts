import { describe, expect, test } from "bun:test";

import { effect } from "@avoid.quest/media/opendaw";

import { computeCompressorCurve } from "./compressor-curve";

const config = {
  ...effect("Compressor", "comp"),
  inputgain: 0,
  knee: 12,
  makeup: 0,
  mix: 1,
  ratio: 4,
  threshold: -24,
};

const levels = (from: number, to: number, step: number) =>
  Float32Array.from(
    { length: Math.round((to - from) / step) + 1 },
    (_, i) => from + i * step
  );

describe("compressor curve", () => {
  test("bends smoothly through the soft knee", () => {
    const inputDb = levels(-40, 0, 0.05);
    const outputDb = computeCompressorCurve(config, inputDb);
    for (let i = 1; i < outputDb.length; i += 1) {
      const step = (outputDb[i] ?? 0) - (outputDb[i - 1] ?? 0);
      expect(step).toBeGreaterThan(0);
      expect(step).toBeLessThanOrEqual(0.05 + 1e-4);
    }
  });

  // What openDAW's Compressor made of a steady level, recorded in Chromium, Firefox and WebKit on
  // 25 December 2026.
  const driven = { ...config, inputgain: 9, makeup: 3, mix: 0.4 };
  test.each([
    ["the knee and the ratio", config, -36, -36],
    ["the knee and the ratio", config, -27, -27.281],
    ["the knee and the ratio", config, -24, -25.125],
    ["the knee and the ratio", config, -21, -23.531],
    ["the knee and the ratio", config, -12, -21],
    ["the knee and the ratio", config, -3, -18.75],
    ["the top ratio", { ...config, ratio: 24 }, -3, -23.125],
    ["the device's input gain and mix", driven, -40, -29.673],
    ["the device's input gain and mix", driven, -30, -20.809],
    ["the device's input gain and mix", driven, -18, -11.444],
    ["the device's input gain and mix", driven, -6, -0.677],
  ])("draws %s as openDAW plays them (%#)", (_, settings, inputDb, heardDb) => {
    const [drawn] = computeCompressorCurve(settings, Float32Array.of(inputDb));
    expect(drawn ?? Number.NaN).toBeCloseTo(heardDb, 2);
  });
});
