/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers */

import { AudioSlider as Slider } from "@avoid.quest/ui";

import { MidiControlWrapper } from "@/components/audio/midi-control-wrapper";

type MixerCrossfaderProps = {
  crossfadePosition: number;
  onCrossfadeChange: (position: number) => void;
};

export function MixerCrossfader({
  crossfadePosition,
  onCrossfadeChange,
}: MixerCrossfaderProps) {
  const handleValueChange = ([value]: number[]) =>
    onCrossfadeChange((value ?? 50) / 100);

  return (
    <MidiControlWrapper targetId="mixer:crossfader">
      {(ghostValue) => (
        <div
          className="flex items-center gap-2"
          title="Crossfader. Double-click the handle to centre."
        >
          <span className="w-3.5 shrink-0 text-center font-mono text-xs font-bold">
            A
          </span>
          <div className="flex-1 py-2" style={{ touchAction: "none" }}>
            <Slider
              aria-label="Crossfader"
              defaultMarkerValue={50}
              defaultValue={[50]}
              ghostValue={
                ghostValue === undefined ? undefined : ghostValue * 100
              }
              max={100}
              min={0}
              onValueChange={handleValueChange}
              size="lg"
              snapToDefault
              step={1}
              value={[crossfadePosition * 100]}
              variant="fader"
            />
          </div>
          <span className="w-9 shrink-0 text-right font-mono text-xs font-bold">
            B
          </span>
        </div>
      )}
    </MidiControlWrapper>
  );
}
