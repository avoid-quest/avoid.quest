import { WRAPPER_PARAMETERS } from "@avoid.quest/media/opendaw";

import type { EffectConfig } from "@/lib/audio";

import { ParamGroup } from "./param-group";
import { ParameterControl } from "./parameter-control";
import { shortName } from "./parameter-rows";

type UniversalParamsProps = {
  effect: EffectConfig;
  onUpdate: (config: Partial<EffectConfig>) => void;
  deckId?: "deck-a" | "deck-b";
  effectId?: string;
  midiTargetPrefix?: string;
};

/** What every effect has: how much of it is heard, and how loud it goes in and comes out. */
export function UniversalParams({
  effect,
  onUpdate,
  deckId,
  effectId,
  midiTargetPrefix,
}: UniversalParamsProps) {
  return (
    <ParamGroup title="Mix">
      {WRAPPER_PARAMETERS.map((parameter) => (
        <ParameterControl
          effect={effect}
          key={parameter.key}
          label={shortName(parameter)}
          onUpdate={onUpdate}
          parameter={parameter}
          targetPrefix={
            midiTargetPrefix ??
            (deckId && effectId ? `${deckId}:effect:${effectId}` : undefined)
          }
        />
      ))}
    </ParamGroup>
  );
}
