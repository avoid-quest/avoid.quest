import type { KnobMapping } from "@avoid.quest/media/opendaw";
import { AudioKnob } from "@avoid.quest/ui";

import { useThrottledParam } from "@/lib/hooks/use-throttled-param";

import { paramFormatters } from "./param-definitions";

type ParamSliderProps = {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  wheelStep?: number;
  mapping?: KnobMapping;
  disabled?: boolean;
  onChange: (value: number) => void;
  formatter?: (value: number) => string;
  formatKey?: keyof typeof paramFormatters;
  defaultValue?: number;
  description?: string;
  bipolar?: boolean;
  ghostValue?: number;
};

export function ParamSlider({
  label,
  value,
  min,
  max,
  step = 0.01,
  wheelStep,
  mapping,
  disabled = false,
  onChange,
  formatter,
  formatKey = "default",
  defaultValue,
  description,
  bipolar,
  ghostValue,
}: ParamSliderProps) {
  const throttledOnChange = useThrottledParam(onChange);
  const fillFromDefault =
    bipolar ?? (defaultValue !== undefined && min < 0 && max > 0);
  const scale = formatKey === "frequency" && min > 0 ? "log" : "linear";

  return (
    <AudioKnob
      bipolar={fillFromDefault}
      defaultValue={defaultValue}
      disabled={disabled}
      format={formatter ?? paramFormatters[formatKey]}
      ghostValue={ghostValue}
      label={label}
      mapping={mapping}
      max={max}
      min={min}
      onChange={throttledOnChange}
      scale={scale}
      size={36}
      step={step}
      title={description ? `${label}: ${description}` : undefined}
      value={value}
      wheelStep={wheelStep}
    />
  );
}
