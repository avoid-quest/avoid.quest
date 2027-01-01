// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers
"use client";

import {
  Alert,
  AlertAction,
  AlertDescription,
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Field,
  FieldLabel,
  FieldTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  AudioSlider as Slider,
} from "@avoid.quest/ui";
import { useSelector } from "@tanstack/react-store";
import {
  ChevronDownIcon,
  ClockIcon,
  CopyIcon,
  HeadphonesIcon,
  InfoIcon,
  RefreshCwIcon,
  Volume2Icon,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";
import { toast } from "sonner";

import { FoldButton } from "@/components/fold-button";
import { useAudioDevices } from "@/lib/audio";
import { captureAudioDiagnostic } from "@/lib/audio/audio-diagnostic";
import { isSinkIdSupported } from "@/lib/audio/utils";
import { getAudioSettings, getDelaySettings } from "@/lib/collections";
import {
  applyCueOutputDevice,
  applyMainOutputDevice,
  autoCompensateLatency,
  setCueOutputDelay,
  setMainOutputDelay,
} from "@/lib/dj-actions";
import { playerStore } from "@/lib/player/current";

function AudioSettingRow({
  title,
  icon: Icon,
  controlId,
  children,
}: {
  title: string;
  icon: LucideIcon;
  /** The labelled control's id, so the title is its accessible name. */
  controlId?: string;
  children: ReactNode;
}) {
  const heading = (
    <>
      <Icon className="text-muted-foreground size-3.5" />
      {title}
    </>
  );
  return (
    <Field
      className="py-3 sm:grid sm:grid-cols-(--setting-columns) sm:items-center"
      orientation="horizontal"
    >
      {controlId ? (
        <FieldLabel className="items-center font-medium" htmlFor={controlId}>
          {heading}
        </FieldLabel>
      ) : (
        <FieldTitle>{heading}</FieldTitle>
      )}
      {children}
    </Field>
  );
}

/**
 * Audio settings panel for the main settings form.
 * Manages input/output device selection with persistence.
 */
export function AudioSettings() {
  const sinkIdSupported = isSinkIdSupported();

  const {
    outputDevices,
    permissionState,
    isLoading,
    requestPermission,
    refreshDevices,
  } = useAudioDevices();

  const isModeOn = useSelector(playerStore, (player) => player !== undefined);

  // Get current settings
  const audioSettings = getAudioSettings();
  const delaySettings = getDelaySettings();
  const [mainOutputId, setMainOutputId] = useState(
    audioSettings.mainOutputId ?? "default"
  );
  const [cueOutputId, setCueOutputId] = useState<string | null>(
    audioSettings.cueOutputId
  );
  const [mainDelayMs, setMainDelayMs] = useState(delaySettings.mainDelayMs);
  const [cueDelayMs, setCueDelayMs] = useState(delaySettings.cueDelayMs);
  const [diagnostic, setDiagnostic] = useState<string | null>(null);
  const [isCapturingDiagnostic, setIsCapturingDiagnostic] = useState(false);

  /**
   * The speakers to choose from. A chosen one stays in the list while it is unplugged, as it plays
   * there again once it is back: a list without it would go back to another.
   */
  const speakersFor = (chosen: string | null, taken: string) => [
    ...outputDevices
      .filter(({ deviceId }) => deviceId && deviceId !== taken)
      .map(({ deviceId, label }) => ({ label, value: deviceId })),
    ...(isModeOn &&
    permissionState === "granted" &&
    chosen !== null &&
    chosen !== "default" &&
    !outputDevices.some(({ deviceId }) => deviceId === chosen)
      ? [{ label: "Unplugged", value: chosen }]
      : []),
  ];
  const mainOutputs = [
    { label: "System default", value: "default" },
    ...speakersFor(mainOutputId, "default"),
  ];
  const cueOutputs = [
    { label: "Off", value: "none" },
    ...speakersFor(cueOutputId, mainOutputId),
  ];

  const handleMainOutputChange = async (value: string | null) => {
    if (value === null) {
      return;
    }
    try {
      await applyMainOutputDevice(value);
      const applied = getAudioSettings();
      setMainOutputId(applied.mainOutputId);
      setCueOutputId(applied.cueOutputId);
    } catch {
      const current = getAudioSettings();
      setMainOutputId(current.mainOutputId);
      setCueOutputId(current.cueOutputId);
      toast.error("Couldn't switch main output");
    }
  };

  const handleCueOutputChange = async (value: string | null) => {
    if (value === null) {
      return;
    }
    const newValue = value === "none" ? null : value;
    try {
      await applyCueOutputDevice(newValue);
      setCueOutputId(getAudioSettings().cueOutputId);
    } catch {
      setCueOutputId(getAudioSettings().cueOutputId);
      toast.error("Couldn't switch CUE output");
    }
  };

  const handleMainDelayChange = async (value: number) => {
    try {
      await setMainOutputDelay(value);
      setMainDelayMs(getDelaySettings().mainDelayMs);
    } catch {
      setMainDelayMs(getDelaySettings().mainDelayMs);
      toast.error("Couldn't set main delay");
    }
  };

  const handleCueDelayChange = async (value: number) => {
    try {
      await setCueOutputDelay(value);
      setCueDelayMs(getDelaySettings().cueDelayMs);
    } catch {
      setCueDelayMs(getDelaySettings().cueDelayMs);
      toast.error("Couldn't set CUE delay");
    }
  };
  const handleMainDelayValues = ([value]: number[]) =>
    handleMainDelayChange(value);
  const handleCueDelayValues = ([value]: number[]) =>
    handleCueDelayChange(value);
  const handleAutoLatency = async () => {
    try {
      const detected = await autoCompensateLatency();
      if (detected === null) {
        toast.error("Couldn't detect latency");
      } else {
        setMainDelayMs(detected);
        toast.success(`Main delay set to ${Math.round(detected)} ms`);
      }
    } catch {
      toast.error("Couldn't detect latency");
    }
  };
  const handleDiagnostic = async () => {
    if (diagnostic) {
      try {
        await navigator.clipboard.writeText(diagnostic);
        setDiagnostic(null);
        toast.success("Audio diagnostic copied");
      } catch {
        toast.error("Couldn't copy audio diagnostic");
      }
      return;
    }
    setIsCapturingDiagnostic(true);
    try {
      const report = await captureAudioDiagnostic();
      setDiagnostic(JSON.stringify(report, null, 2));
      toast.success("Audio diagnostic ready to copy");
    } catch {
      toast.error("Couldn't capture audio diagnostic");
    }
    setIsCapturingDiagnostic(false);
  };
  let diagnosticLabel = "Capture audio diagnostic";
  if (isCapturingDiagnostic) {
    diagnosticLabel = "Capturing 5s…";
  } else if (diagnostic) {
    diagnosticLabel = "Copy audio diagnostic";
  }

  return (
    <div className="space-y-4">
      {/* Permission request */}
      {sinkIdSupported && permissionState !== "granted" && (
        <Alert className="py-2.5">
          <InfoIcon />
          <AlertDescription className="text-xs">
            Grant microphone permission to see device names and select audio
            devices.
          </AlertDescription>
          <AlertAction>
            <Button
              disabled={isLoading}
              onClick={requestPermission}
              size="sm"
              variant="outline"
            >
              {isLoading ? "Requesting…" : "Grant permission"}
            </Button>
          </AlertAction>
        </Alert>
      )}

      <div className="divide-y">
        <AudioSettingRow
          controlId={sinkIdSupported ? "main-output" : undefined}
          icon={Volume2Icon}
          title="Main output"
        >
          {sinkIdSupported ? (
            <div className="flex min-w-0 gap-2">
              <Select
                onValueChange={handleMainOutputChange}
                value={mainOutputId}
              >
                <SelectTrigger className="min-w-0 flex-1" id="main-output">
                  <SelectValue placeholder="Select output device" />
                </SelectTrigger>
                <SelectContent>
                  {mainOutputs.map(({ label, value }) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {permissionState === "granted" && (
                <Button
                  aria-label="Refresh audio devices"
                  className="shrink-0"
                  disabled={isLoading}
                  onClick={refreshDevices}
                  size="icon"
                  title="Refresh audio devices"
                  variant="outline"
                >
                  <RefreshCwIcon
                    className={`size-3.5 ${isLoading ? "animate-spin" : ""}`}
                  />
                </Button>
              )}
            </div>
          ) : (
            <p className="text-muted-foreground text-sm">System default</p>
          )}
        </AudioSettingRow>

        <AudioSettingRow icon={ClockIcon} title="Main delay">
          <div className="flex min-w-0 items-center gap-3">
            <Slider
              aria-label="Main delay"
              aria-valuetext={`${mainDelayMs} ms`}
              className="min-w-24 flex-1"
              defaultValue={[0]}
              max={500}
              min={0}
              onValueChange={handleMainDelayValues}
              step={1}
              value={[mainDelayMs]}
              wheelStep={1}
            />
            <span className="text-muted-foreground text-2xs w-10 text-right font-mono tabular-nums">
              {mainDelayMs} ms
            </span>
            <Button
              onClick={handleAutoLatency}
              size="sm"
              title="Auto-detect system latency"
              variant="outline"
            >
              Auto
            </Button>
          </div>
        </AudioSettingRow>

        <AudioSettingRow
          controlId={sinkIdSupported ? "cue-output" : undefined}
          icon={HeadphonesIcon}
          title="CUE output"
        >
          {sinkIdSupported ? (
            <Select
              onValueChange={handleCueOutputChange}
              value={cueOutputId ?? "none"}
            >
              <SelectTrigger
                className="min-w-0 flex-1 sm:w-full"
                id="cue-output"
              >
                <SelectValue placeholder="Select CUE output" />
              </SelectTrigger>
              <SelectContent>
                {cueOutputs.map(({ label, value }) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <p className="text-muted-foreground text-sm">
              CUE output requires Chrome or Edge for output device selection.
            </p>
          )}
        </AudioSettingRow>

        {Boolean(cueOutputId) && (
          <AudioSettingRow icon={ClockIcon} title="CUE delay">
            <div className="flex min-w-0 items-center gap-3">
              <Slider
                aria-label="CUE delay"
                aria-valuetext={`${cueDelayMs} ms`}
                className="min-w-24 flex-1"
                defaultValue={[0]}
                max={500}
                min={0}
                onValueChange={handleCueDelayValues}
                step={1}
                value={[cueDelayMs]}
                wheelStep={1}
              />
              <span className="text-muted-foreground text-2xs w-10 text-right font-mono tabular-nums">
                {cueDelayMs} ms
              </span>
            </div>
          </AudioSettingRow>
        )}
      </div>

      <Collapsible>
        <CollapsibleTrigger render={<FoldButton className="group" />}>
          <span className="text-muted-foreground hover:text-foreground flex items-center gap-1.5 text-xs">
            <ChevronDownIcon className="size-3.5 transition-transform group-data-panel-open:rotate-180" />
            Troubleshooting
          </span>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="pt-3">
            <Button
              disabled={isCapturingDiagnostic}
              onClick={handleDiagnostic}
              size="sm"
              variant="outline"
            >
              <CopyIcon className="size-3.5" />
              {diagnosticLabel}
            </Button>
          </div>
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}
