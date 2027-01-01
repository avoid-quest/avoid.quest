import { effect } from "@avoid.quest/media/opendaw";
import type {
  OpenDawEffectOfType,
  OpenDawEffectType,
} from "@avoid.quest/media/opendaw";

const CHROMATIC = 0;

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
