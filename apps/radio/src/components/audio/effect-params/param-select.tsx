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
      <Label className="text-muted-foreground font-mono text-[9px] tracking-wider uppercase">
        {label}
      </Label>
      <Select
        disabled={disabled}
        items={options}
        onValueChange={handleValueChange}
        value={value}
      >
        <SelectTrigger
          aria-label={label}
          className="h-6 px-2 text-xs data-[size=sm]:h-6"
          size="sm"
        >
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
