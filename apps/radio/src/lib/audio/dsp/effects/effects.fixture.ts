import { effect } from "@avoid.quest/media/opendaw";
import type {
  OpenDawEffectOfType,
  OpenDawEffectType,
} from "@avoid.quest/media/opendaw";

/** An effect as openDAW starts it, but off, as Radio adds one. */
export const offEffect = <TType extends OpenDawEffectType>(
  type: TType,
  id: string,
  order = 0
): OpenDawEffectOfType<TType> => ({
  ...effect(type, id),
  enabled: false,
  order,
});
