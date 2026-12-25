import { isCoupledParameter as isOpenDawCoupledParameter } from "@avoid.quest/media/opendaw";
import type { OpenDawEffectParamTarget } from "@avoid.quest/media/opendaw";

import type { EffectConfig } from "../effects/types.js";

export { effectFieldsAreStructural } from "@avoid.quest/media/opendaw";

export function isCoupledParameter(
  effect: EffectConfig,
  target: OpenDawEffectParamTarget
): boolean {
  return isOpenDawCoupledParameter({ config: effect }, target);
}
