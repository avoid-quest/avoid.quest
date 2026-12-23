import { MAX_MONITORING_CHANNELS } from "@avoid.quest/media/opendaw";
import type { OpenDawFallbackCause } from "@avoid.quest/media/opendaw";

import { EFFECT_DEFINITIONS } from "./effect-definitions.js";
import { isEffectType } from "./types.js";

/** Why effects run on the compatibility engine instead of openDAW. */
export type EffectsFallbackCause = OpenDawFallbackCause;

/** `cause` in plain words, as a clause after "because". */
export function describeFallback(cause: EffectsFallbackCause): string {
  if (cause === "capacity") {
    return `openDAW's ${MAX_MONITORING_CHANNELS} monitoring input channels are in use: each stereo FX lane or unit takes two, and so does each distinct key input`;
  }
  if (cause === "not-isolated") {
    return "this browser can't run openDAW";
  }
  if (cause === "startup-failed") {
    return "openDAW couldn't start";
  }
  const [kind, type] = cause.split(":");
  const name = isEffectType(type) ? EFFECT_DEFINITIONS[type].name : "an effect";
  return kind === "external"
    ? `${name} only runs there`
    : `this ${name} configuration only runs there`;
}
