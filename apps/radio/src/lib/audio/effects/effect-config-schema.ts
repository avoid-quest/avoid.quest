import {
  describeEffect,
  effectConfigSchema as kitSchema,
  isEffectContainer,
  validateEffectTree,
  visitEffectTree,
} from "@avoid.quest/media/opendaw";
import { Schema } from "effect";
import { z } from "zod";

import { WENT_TO } from "./old-names.js";
import { convertRetiredEffect } from "./retired-effects.js";
import type { EffectConfig } from "./types.js";
import { numberOf } from "./values.js";

export const MAX_CHAIN_GAIN = 4;

const { "~standard": standard } = Schema.toStandardSchemaV1(kitSchema);

function withinReach(effect: EffectConfig): EffectConfig {
  const numbers = describeEffect(effect.type).parameters.flatMap(
    (parameter): [string, number][] => {
      if (parameter.kind !== "number") {
        return [];
      }
      const { key, max, min } = parameter;
      const [from, to] = WENT_TO[effect.type]?.[key] ?? [min, max];
      const value = Math.max(numberOf(effect, key), Math.min(min, from));
      return [[key, Math.min(value, Math.max(max, to))]];
    }
  );
  return {
    ...effect,
    ...Object.fromEntries(numbers),
    ...(isEffectContainer(effect) && {
      chains: effect.chains.map((chain) => ({
        ...chain,
        effects: chain.effects.map(withinReach),
      })),
    }),
  };
}

export const effectConfigSchema: z.ZodType<EffectConfig> = z
  .unknown()
  .transform((value, context) => {
    const result = standard.validate(convertRetiredEffect(value));
    if (result instanceof Promise) {
      throw new TypeError("Effect config decoding must be synchronous");
    }
    if (!result.issues) {
      return withinReach(result.value);
    }
    for (const issue of result.issues) {
      context.addIssue({
        code: "custom",
        message: issue.message,
        path: issue.path?.map((segment) =>
          typeof segment === "object" ? segment.key : segment
        ),
      });
    }
    return z.NEVER;
  });

function nodeEffectIssues(root: EffectConfig): string[] {
  const issues = validateEffectTree([root], new Set()).filter((issue) =>
    issue.startsWith("Duplicate")
  );
  visitEffectTree([root], (effect) => {
    const [, most] = WENT_TO[effect.type]?.outputGain ?? [0, MAX_CHAIN_GAIN];
    if (effect.outputGain > most) {
      issues.push(`Post-FX Trim must be at most ${most}`);
    }
    for (const { gain, pan } of isEffectContainer(effect)
      ? effect.chains
      : []) {
      if (gain < 0 || gain > MAX_CHAIN_GAIN || Math.abs(pan) > 1) {
        issues.push("A branch is louder or further out than its sliders go");
      }
    }
  });
  return issues;
}

export const nodeEffectConfigSchema = effectConfigSchema.superRefine(
  (effect, context) => {
    for (const message of nodeEffectIssues(effect)) {
      context.addIssue({ code: "custom", message });
    }
  }
);
