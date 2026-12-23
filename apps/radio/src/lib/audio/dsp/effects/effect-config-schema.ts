/**
 * Effect Config Schema
 *
 * Zod schemas for a stored EffectConfig tree, decoded by kit's openDAW
 * schema with Radio's own effects as its external catalog. Playback sessions
 * read it as "stored"; Node graph patches as "node".
 */

import { makeEffectConfigSchema } from "@avoid.quest/media/opendaw";
import type {
  EffectConfigStrictness,
  ExternalEffectCatalog,
} from "@avoid.quest/media/opendaw";
import { Schema } from "effect";
import { z } from "zod";

import { RADIO_EFFECT_DEFINITIONS } from "./effect-definitions.js";
import { isRadioEffectType } from "./types.js";
import type { EffectConfig, RadioExternalEffectConfig } from "./types.js";

export { MAX_CHAIN_GAIN } from "@avoid.quest/media/opendaw";

const RADIO_EXTERNAL_EFFECTS: ExternalEffectCatalog<RadioExternalEffectConfig> =
  {
    definitions: RADIO_EFFECT_DEFINITIONS,
    is: (config): config is RadioExternalEffectConfig =>
      typeof config === "object" &&
      config !== null &&
      "type" in config &&
      isRadioEffectType(config.type),
  };

function createEffectConfigSchema(
  strictness: EffectConfigStrictness
): z.ZodType<EffectConfig> {
  const { "~standard": standard } = Schema.toStandardSchemaV1(
    makeEffectConfigSchema({ external: RADIO_EXTERNAL_EFFECTS, strictness })
  );
  return z.unknown().transform((value, context) => {
    const result = standard.validate(value);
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
