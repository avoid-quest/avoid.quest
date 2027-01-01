/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers */
import {
  cn,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@avoid.quest/ui";

import { ControlCaption } from "../control-caption";

type SelectOption = {
  value: string;
  label: string;
};

type ParamSelectProps = {
  label: string;
  value: string;
  options: readonly SelectOption[];
  disabled?: boolean;
  onChange: (value: string) => void;
  className?: string;
};

export function ParamSelect({
  label,
  value,
  options,
  disabled = false,
  onChange,
  className,
}: ParamSelectProps) {
  function handleValueChange(next: string | null) {
    if (next !== null) {
      onChange(next);
    }
  }

  return (
    <div className={cn("w-40 space-y-1", className)}>
      <Label>
        <ControlCaption>{label}</ControlCaption>
      </Label>
      <Select
        disabled={disabled}
        onValueChange={handleValueChange}
        value={value}
      >
        <SelectTrigger aria-label={label} size="xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
