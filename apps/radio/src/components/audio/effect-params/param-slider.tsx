import { sliderScale } from "@avoid.quest/media/opendaw";
/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers */
import { AudioKnob } from "@avoid.quest/ui";

import { useThrottledParam } from "@/lib/hooks/use-throttled-param";

import { formatParam } from "./param-definitions";
import type { ParamFormatter } from "./param-definitions";

type ParamSliderProps = {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  wheelStep?: number;
  disabled?: boolean;
  onChange: (value: number) => void;
  formatter?: ParamFormatter;
  formatKey?: string;
  defaultValue?: number;
  /** Tooltip description shown on hover */
  description?: string;
  /** Fill the knob's arc from the default outward (pan, filter, offsets). */
  bipolar?: boolean;
  /** Where a MIDI knob stands that hasn't met `value`. */
  ghostValue?: number;
};

/** A numeric effect parameter, shown as a knob like every other DJ control. */
export function ParamSlider({
  label,
  value,
  min,
  max,
  step = 0.01,
  wheelStep,
  disabled = false,
  onChange,
  formatter,
  formatKey = "default",
  defaultValue,
  description,
  bipolar,
  ghostValue,
}: ParamSliderProps) {
  // Throttle onChange to ~30fps to prevent overwhelming audio manager
  const throttledOnChange = useThrottledParam(onChange);
  const format = (next: number) =>
    formatter ? formatter(next) : formatParam(formatKey, next, formatter);
  const fillFromDefault =
    bipolar ?? (defaultValue !== undefined && min < 0 && max > 0);
  const scale = sliderScale({ formatKey, min });

  return (
    <AudioKnob
      bipolar={fillFromDefault}
      defaultValue={defaultValue}
      disabled={disabled}
      format={format}
      ghostValue={ghostValue}
      label={label}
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
