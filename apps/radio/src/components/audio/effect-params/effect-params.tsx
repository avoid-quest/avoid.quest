import { describeEffect, isEffectContainer } from "@avoid.quest/media/opendaw";

import type { EffectConfig } from "@/lib/audio";

import { BandParams } from "./band-params";
import { ContainerParams } from "./container-params";
import { ParamGroup } from "./param-group";
import { ParameterControl } from "./parameter-control";
import { parameterBands, parameterRows, shortName } from "./parameter-rows";
import { SidechainParams } from "./sidechain-params";
import { Tone3000ModelParams } from "./tone3000-model-params";
import { UniversalParams } from "./universal-params";
import { WerkstattParams } from "./werkstatt-params";

type EffectParamsProps = {
  effect: EffectConfig;
  onUpdate: (config: Partial<EffectConfig>) => void;
  deckId?: "deck-a" | "deck-b";
  effectId?: string;
  /** Current position in the effect tree; nested containers keep this depth. */
  depth?: number;
  /**
   * Where MIDI learn targets start, e.g. `node:<nodeId>` in Node mode. DJ
   * decks leave it unset and get `<deckId>:effect:<effectId>`.
   */
  midiTargetPrefix?: string;
};

/** Every setting of an effect, laid out from what openDAW says about it. */
export function EffectParams({
  effect,
  onUpdate,
  deckId,
  effectId,
  depth = 0,
  midiTargetPrefix,
}: EffectParamsProps) {
  if (isEffectContainer(effect)) {
    return (
      <ContainerParams
        deckId={deckId}
        depth={depth}
        effect={effect}
        effectId={effectId}
        midiTargetPrefix={midiTargetPrefix}
        onUpdate={onUpdate}
      />
    );
  }

  const targetPrefix =
    midiTargetPrefix ??
    (deckId && effectId ? `${deckId}:effect:${effectId}` : undefined);
  const bands = parameterBands(effect.type);

  return (
    <div className="space-y-4">
      {bands.length > 0 ? (
        <BandParams
          bands={bands}
          effect={effect}
          onUpdate={onUpdate}
          targetPrefix={targetPrefix}
        />
      ) : null}
      <div className="flex flex-wrap items-start gap-x-2 gap-y-3">
        {parameterRows(effect.type).map(
          ({ isFolded = false, parameters, title }, index) => (
            <ParamGroup
              className={index === 0 ? "border-t-0 pt-0" : undefined}
              collapsible={isFolded}
              defaultOpen={!isFolded}
              key={title ?? "rest"}
              title={title}
            >
              {parameters.map((parameter) => (
                <ParameterControl
                  effect={effect}
                  key={parameter.key}
                  label={shortName(parameter, title)}
                  onUpdate={onUpdate}
                  parameter={parameter}
                  targetPrefix={targetPrefix}
                />
              ))}
            </ParamGroup>
          )
        )}
        <UniversalParams
          deckId={deckId}
          effect={effect}
          effectId={effectId}
          midiTargetPrefix={midiTargetPrefix}
          onUpdate={onUpdate}
        />
      </div>
      {describeEffect(effect.type).sidechain ? (
        <SidechainParams deckId={deckId} effect={effect} onUpdate={onUpdate} />
      ) : null}
      {effect.type === "Werkstatt" ? (
        <WerkstattParams effect={effect} onUpdate={onUpdate} />
      ) : null}
      {effect.type === "NeuralAmp" ? (
        <Tone3000ModelParams effect={effect} onUpdate={onUpdate} />
      ) : null}
    </div>
  );
}
