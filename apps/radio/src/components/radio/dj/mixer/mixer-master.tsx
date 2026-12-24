/** biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers */
import { AudioKnob, LevelMeter, AudioSlider as Slider } from "@avoid.quest/ui";
import { HeadphonesIcon } from "lucide-react";

import { MidiControlWrapper } from "@/components/audio/midi-control-wrapper";
import { MASTER, useDeskLevel } from "@/lib/hooks/use-level";

import { formatPercent } from "../shared/format-utils";

type MixerMasterProps = {
  masterVolume: number;
  headphoneVolume: number;
  isCueActive: boolean;
  onMasterVolumeChange: (volume: number) => void;
  onHeadphoneVolumeChange: (volume: number) => void;
};

/**
 * The master strip between the two channels: cue volume where the channel
 * knobs sit, then the master fader with its meter, in the same rows.
 */
export function MixerMaster({
  masterVolume,
  headphoneVolume,
  isCueActive,
  onMasterVolumeChange,
  onHeadphoneVolumeChange,
}: MixerMasterProps) {
  const handleMasterVolumeChange = ([value]: number[]) =>
    onMasterVolumeChange((value ?? 0) / 100);
  const readLevel = useDeskLevel("main", MASTER);

  return (
    <div className="row-span-4 grid grid-rows-subgrid justify-items-center">
      <div />
      <div className="flex items-start">
        {isCueActive ? (
          <MidiControlWrapper targetId="mixer:headphone-volume">
            {(ghostValue) => (
              <div className="flex flex-col items-center">
                <AudioKnob
                  defaultValue={1}
                  format={formatPercent}
                  ghostValue={ghostValue}
                  label="cue"
                  max={1}
                  min={0}
                  onChange={onHeadphoneVolumeChange}
                  size={36}
                  title={`Cue volume: ${formatPercent(headphoneVolume)}`}
                  value={headphoneVolume}
                />
                <HeadphonesIcon className="text-muted-foreground size-3" />
              </div>
            )}
          </MidiControlWrapper>
        ) : null}
      </div>
      <MidiControlWrapper targetId="mixer:master-volume">
        {(ghostValue) => (
          <div
            className="flex h-full min-h-0 items-stretch gap-2"
            style={{ touchAction: "none" }}
            title="Master volume. Double-click the handle for 100%."
          >
            <div className="flex h-full min-h-0 flex-col items-center gap-1">
              <span className="text-2xs w-8 shrink-0 text-center font-mono tabular-nums">
                {formatPercent(masterVolume)}
              </span>
              <Slider
                aria-label="Master volume"
                className="min-h-0 flex-1"
                defaultMarkerValue={100}
                defaultValue={[100]}
                ghostValue={
                  ghostValue === undefined ? undefined : ghostValue * 100
                }
                max={100}
                min={0}
                onValueChange={handleMasterVolumeChange}
                orientation="vertical"
                step={1}
                value={[masterVolume * 100]}
                variant="fader"
              />
              <span className="text-muted-foreground text-2xs font-mono tracking-wider uppercase">
                out
              </span>
            </div>
            <div className="flex w-4 py-5">
              <LevelMeter
                className="h-full"
                label="Master level"
                read={readLevel}
              />
            </div>
          </div>
        )}
      </MidiControlWrapper>
      <div />
    </div>
  );
}
