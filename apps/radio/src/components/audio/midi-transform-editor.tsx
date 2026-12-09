/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers */
/**
 * Editor for MIDI mapping transforms (invert, min/max, curve).
 */

import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
} from "@avoid.quest/ui";
import { useId } from "react";
import { Slider } from "@/components/ui/audio-slider";
import {
  DEFAULT_TRANSFORM,
  getMidiControl,
  type MidiTargetId,
  type MidiTransform,
} from "@/lib/midi";

type MidiTransformEditorProps = {
  targetId: MidiTargetId;
  transform: MidiTransform;
};

const CURVE_LABELS: Record<MidiTransform["curve"], string> = {
  exp: "Exponential",
  linear: "Linear",
  log: "Logarithmic",
};

export function MidiTransformEditor({
  targetId,
  transform,
}: MidiTransformEditorProps) {
  const invertId = useId();
  function updateMappingTransform(patch: Partial<MidiTransform>) {
    getMidiControl().change({
      patch,
      targetId,
      type: "update-transform",
    });
  }

  function updateInvert(invert: boolean) {
    updateMappingTransform({ invert });
  }

  function updateMin([min]: number[]) {
    updateMappingTransform({ min });
  }

  function updateMax([max]: number[]) {
    updateMappingTransform({ max });
  }

  function updateCurve(curve: MidiTransform["curve"] | null) {
    if (curve !== null) {
      updateMappingTransform({ curve });
    }
  }

  function resetTransform() {
    updateMappingTransform({ ...DEFAULT_TRANSFORM });
  }

  return (
    <div className="space-y-3">
      {/* Invert */}
      <label className="flex items-center gap-2 text-xs" htmlFor={invertId}>
        <Switch
          checked={transform.invert}
          id={invertId}
          onCheckedChange={updateInvert}
        />
        Invert
      </label>

      {/* Min */}
      <div className="space-y-0.5">
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground text-xs">Min</span>
          <span className="font-mono text-muted-foreground text-xs">
            {transform.min.toFixed(2)}
          </span>
        </div>
        <Slider
          aria-label="Transform minimum"
          defaultValue={[DEFAULT_TRANSFORM.min]}
          max={1}
          min={0}
          onValueChange={updateMin}
          step={0.01}
          value={[transform.min]}
        />
      </div>

      {/* Max */}
      <div className="space-y-0.5">
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground text-xs">Max</span>
          <span className="font-mono text-muted-foreground text-xs">
            {transform.max.toFixed(2)}
          </span>
        </div>
        <Slider
          aria-label="Transform maximum"
          defaultValue={[DEFAULT_TRANSFORM.max]}
          max={1}
          min={0}
          onValueChange={updateMax}
          step={0.01}
          value={[transform.max]}
        />
      </div>

      {/* Curve */}
      <div className="space-y-0.5">
        <span className="text-muted-foreground text-xs">Curve</span>
        <Select
          items={CURVE_LABELS}
          onValueChange={updateCurve}
          value={transform.curve}
        >
          <SelectTrigger
            aria-label="Curve"
            className="h-6 px-2 text-xs data-[size=sm]:h-6"
            size="sm"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="linear">Linear</SelectItem>
            <SelectItem value="log">Logarithmic</SelectItem>
            <SelectItem value="exp">Exponential</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Reset */}
      <Button
        className="h-7 w-full text-muted-foreground text-xs"
        onClick={resetTransform}
        size="sm"
        variant="outline"
      >
        Reset transform
      </Button>
    </div>
  );
}
