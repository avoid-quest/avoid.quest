import type { EffectParameter } from "@avoid.quest/media/opendaw";

import { MidiControlWrapper } from "@/components/audio/midi-control-wrapper";
import type { EffectConfig } from "@/lib/audio";

import { ParamSelect } from "./param-select";
import { ParamSlider } from "./param-slider";
import { ParamSwitch } from "./param-switch";
import { isTwoSided } from "./parameter-rows";

export const optionValue = (
  parameter: Extract<EffectParameter, { kind: "choice" }>,
  text: string
) => parameter.options.find(({ value }) => String(value) === text)?.value;

export const knobTravel = ({
  mapping,
}: Extract<EffectParameter, { kind: "number" }>) =>
  mapping.floating() ? mapping : undefined;

type ParameterControlProps = {
  parameter: EffectParameter;
  label: string;
  effect: EffectConfig;
  onUpdate: (config: Partial<EffectConfig>) => void;
  targetPrefix?: string;
  selectClassName?: string;
};

export function ParameterControl({
  parameter,
  label,
  effect,
  onUpdate,
  targetPrefix,
  selectClassName,
}: ParameterControlProps) {
  const { description, key } = parameter;
  const value: unknown = Reflect.get(effect, key) ?? parameter.rest;
  const update = (next: unknown) => onUpdate({ [key]: next });

  if (parameter.kind === "choice") {
    const isKeyed = key === "modulatorSource" && effect.sidechain !== undefined;
    return (
      <ParamSelect
        className={selectClassName}
        label={label}
        onChange={(next) =>
          onUpdate({
            [key]: optionValue(parameter, next),
            ...(isKeyed && { sidechain: undefined }),
          })
        }
        options={parameter.options.map((option) => ({
          label: option.name,
          value: String(option.value),
        }))}
        value={isKeyed ? "external" : String(value)}
      />
    );
  }
  if (parameter.kind === "switch") {
    return (
      <ParamSwitch
        checked={value === true}
        description={description}
        id={`${effect.id}-${key}`}
        label={label}
        onChange={update}
      />
    );
  }
  if (typeof value !== "number") {
    return null;
  }
  const { max, min, rest, step, text } = parameter;
  const knob = (ghostValue?: number) => (
    <ParamSlider
      bipolar={isTwoSided(parameter)}
      defaultValue={rest}
      description={description}
      formatter={text}
      ghostValue={ghostValue}
      label={label}
      mapping={knobTravel(parameter)}
      max={max}
      min={min}
      onChange={update}
      step={step}
      value={value}
    />
  );
  return targetPrefix ? (
    <MidiControlWrapper targetId={`${targetPrefix}:${key}`}>
      {knob}
    </MidiControlWrapper>
  ) : (
    knob()
  );
}
