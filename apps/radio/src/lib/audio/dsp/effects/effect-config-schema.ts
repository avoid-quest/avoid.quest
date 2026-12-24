/**
 * Effect Config Schema
 *
 * Zod schemas for a stored EffectConfig tree: retired effects are converted,
 * then kit's openDAW schema decodes it. Playback sessions read it as "stored";
 * Node patches as "node".
 */

import { makeEffectConfigSchema } from "@avoid.quest/media/opendaw";
import type { EffectConfigStrictness } from "@avoid.quest/media/opendaw";
import { Schema } from "effect";
import { z } from "zod";

import { convertRetiredEffect } from "./retired-effects.js";
import type { EffectConfig } from "./types.js";

export { MAX_CHAIN_GAIN } from "@avoid.quest/media/opendaw";

function createEffectConfigSchema(
  strictness: EffectConfigStrictness
): z.ZodType<EffectConfig> {
  const { "~standard": standard } = Schema.toStandardSchemaV1(
    makeEffectConfigSchema({ strictness })
  );
  return z.unknown().transform((value, context) => {
    const result = standard.validate(convertRetiredEffect(value));
    if (result instanceof Promise) {
      throw new TypeError("Effect config decoding must be synchronous");
    }
    if (!result.issues) {
      return result.value;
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
}

/**
 * A stored effect, as a playback channel holds it (Single, DJ and the
 * compiled lanes of Node): out-of-range params are clamped.
 */
export const effectConfigSchema = createEffectConfigSchema("stored");

/** An FX node's config in a patch: anything its controls can't set is refused. */
export const nodeEffectConfigSchema = createEffectConfigSchema("node");
