import { describe, expect, test } from "bun:test";

import { deleteNamModel, saveNamModel } from "../dsp/effects/nam-model-store";
import { createDefaultEffectConfig } from "../dsp/effects/registry";
import { getEffectParamDefs } from "../dsp/effects/schema";
import type {
  CompressorConfig,
  EffectConfig,
  EffectType,
} from "../dsp/effects/types";
import { EFFECT_TYPES } from "../dsp/effects/types";
import {
  convertEffectConfig,
  convertPartialEffectConfig,
  toPlainEffectConfig,
} from "./audio-manager-effects";

function readConfigValue(config: EffectConfig, key: string): unknown {
  return (config as unknown as Record<string, unknown>)[key];
}

describe("audio manager effect config conversion", () => {
  test("removes proxies before configs cross the AudioWorklet boundary", () => {
    const config = new Proxy(
      createDefaultEffectConfig("frequencySplit", "split", 0),
      {}
    );

    expect(() => structuredClone(config)).toThrow();
    expect(() => structuredClone(toPlainEffectConfig(config))).not.toThrow();
  });

  test("converts every schema parameter from default configs into worklet params", () => {
    for (const type of EFFECT_TYPES) {
      const config = createDefaultEffectConfig(type, `effect-${type}`, 0);
      const converted = convertEffectConfig(config);

      for (const param of getEffectParamDefs(type)) {
        const original = readConfigValue(config, param.key);
        const convertedValue = converted[param.key];

        if (param.type === "checkbox") {
          expect(convertedValue).toBe(original ? 1 : 0);
        } else {
          expect(convertedValue).toBe(original as string | number);
        }
      }
    }
  });

  test("converts universal parameters without aliasing native wet and dry", () => {
    const config = {
      ...createDefaultEffectConfig("compressor", "compressor-1", 2),
      autoAttack: true,
      autoMakeup: true,
      autoRelease: true,
      dryWet: 0.25,
      enabled: true,
      inputGain: 0.8,
      lookahead: false,
      outputGain: 0.7,
    } as CompressorConfig;

    expect(convertEffectConfig(config)).toEqual({
      attack: 2,
      autoAttack: 1,
      autoattack: 0,
      autoMakeup: 1,
      automakeup: 1,
      autoRelease: 1,
      autorelease: 0,
      dryWet: 0.25,
      enabled: 1,
      inputGain: 0.8,
      inputgain: 0,
      knee: 6,
      lookahead: 0,
      makeup: 0,
      mix: 1,
      outputGain: 0.7,
      ratio: 4,
      release: 140,
      threshold: -10,
      type: "compressor",
    });
  });

  test("keeps effect ordering out of converted worklet params", () => {
    const config = createDefaultEffectConfig(
      "delay" satisfies EffectType,
      "delay-1",
      12
    );

    expect(convertEffectConfig(config)).not.toHaveProperty("order");
  });

  test("converts partial configs using the explicit effect type", () => {
    expect(
      convertPartialEffectConfig("delay", {
        delayTime: 0.5,
        dryWet: 0.4,
        enabled: false,
        feedback: 0.2,
      } as Partial<EffectConfig>)
    ).toEqual({
      delayTime: 0.5,
      dryWet: 0.4,
      enabled: 0,
      feedback: 0.2,
    });
  });

  test("does not convert parameters from a different effect type", () => {
    expect(
      convertPartialEffectConfig("delay", {
        delayTime: 0.25,
        threshold: -30,
      } as Partial<EffectConfig>)
    ).toEqual({
      delayTime: 0.25,
    });
  });

  test("preserves explicit sidechain removal and disables only the updated effect", () => {
    const plain = toPlainEffectConfig({
      sidechain: undefined,
    } as Partial<EffectConfig>);

    expect(Object.hasOwn(plain, "sidechain")).toBe(true);
    expect(convertPartialEffectConfig("compressor", plain)).toEqual({
      sidechainEnabled: 0,
    });
    expect(
      convertPartialEffectConfig("gate", {
        sidechain: { channelId: "deck-b" },
      } as Partial<EffectConfig>)
    ).toEqual({ sidechainEnabled: 1 });
  });

  test("marks neural amps available only when model data is actually loaded", async () => {
    const modelId = "local-nam:conversion-test";
    const missing = {
      ...createDefaultEffectConfig("neuralAmp", "missing", 0),
      modelId: "local-nam:missing",
    };
    expect(convertEffectConfig(missing)).toHaveProperty("modelAvailable", 0);
    expect(
      convertPartialEffectConfig("neuralAmp", { modelData: "{}" })
    ).toHaveProperty("modelAvailable", 1);

    await saveNamModel(modelId, "{}");
    try {
      expect(
        convertPartialEffectConfig("neuralAmp", { modelId })
      ).toHaveProperty("modelAvailable", 1);
    } finally {
      await deleteNamModel(modelId);
    }
  });
});
