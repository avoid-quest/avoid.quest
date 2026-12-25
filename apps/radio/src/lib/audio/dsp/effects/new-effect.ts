import { effect } from "@avoid.quest/media/opendaw";
import type {
  OpenDawEffectOfType,
  OpenDawEffectType,
} from "@avoid.quest/media/opendaw";

const CHROMATIC = 0;

/**
 * An effect as somebody adds or resets it: off, and as openDAW starts it. Only an Autotune starts
 * chromatic, as openDAW's C major moves a song in another key to wrong notes.
 */
export const newEffect = <TType extends OpenDawEffectType>(
  type: TType,
  id: string,
  order = 0
): OpenDawEffectOfType<TType> => ({
  ...effect(type, id),
  ...(type === "Autotune" && { scale: CHROMATIC }),
  enabled: false,
  order,
});
