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

import { captureMobileAudioDiagnostic, useAudioDevices } from "@/lib/audio";
import { getAudioSettings, getDelaySettings } from "@/lib/collections";
import {
  applyCueOutputDevice,
  applyMainOutputDevice,
  autoCompensateLatency,
  setCueOutputDelay,
  setMainOutputDelay,
} from "@/lib/dj-actions";
import { getOutputRouting } from "@/lib/output-routing.js";

/**
 * Audio settings panel for the main settings form.
 * Manages input/output device selection with persistence.

 */
export function AudioSettings() {
  const sinkIdSupported =
    getOutputRouting().getSnapshot().sinkSelectionSupported;

  const {
    outputDevices,
    permissionState,
    isLoading,
    requestPermission,
    refreshDevices,
  } = useAudioDevices();

  // Get current settings
  const audioSettings = getAudioSettings();
  const delaySettings = getDelaySettings();
  const [mainOutputId, setMainOutputId] = useState(
    audioSettings.mainOutputId ?? "default"
  );
  const [cueOutputId, setCueOutputId] = useState<string | null>(
    audioSettings.cueOutputId
  );
  const [mainDelayMs, setMainDelayMsState] = useState(
    delaySettings.mainDelayMs
  );
  const [cueDelayMs, setCueDelayMsState] = useState(delaySettings.cueDelayMs);
  const [diagnostic, setDiagnostic] = useState<string | null>(null);
  const [isCapturingDiagnostic, setIsCapturingDiagnostic] = useState(false);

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
      setMainDelayMsState(getDelaySettings().mainDelayMs);
    } catch {
      setMainDelayMsState(getDelaySettings().mainDelayMs);
      toast.error("Couldn't set main delay");
    }
  };

  const handleCueDelayChange = async (value: number) => {
    try {
      await setCueOutputDelay(value);
      setCueDelayMsState(getDelaySettings().cueDelayMs);
    } catch {
      setCueDelayMsState(getDelaySettings().cueDelayMs);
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
        setMainDelayMsState(detected);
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
      const report = await captureMobileAudioDiagnostic();
      setDiagnostic(JSON.stringify(report, null, 2));
      toast.success("Audio diagnostic ready to copy");
    } catch {
      toast.error("Couldn't capture audio diagnostic");
    } finally {
      setIsCapturingDiagnostic(false);
    }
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
                items={[
                  { label: "System default", value: "default" },
                  ...outputDevices
                    .filter(
                      (device) =>
                        device.deviceId && device.deviceId !== "default"
                    )
                    .map((device) => ({
                      label: device.label,
                      value: device.deviceId,
                    })),
                ]}
                onValueChange={handleMainOutputChange}
                value={mainOutputId}
              >
                <SelectTrigger className="min-w-0 flex-1" id="main-output">
                  <SelectValue placeholder="Select output device" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="default">System default</SelectItem>
                  {outputDevices
                    .filter(
                      (device) =>
                        device.deviceId && device.deviceId !== "default"
                    )
                    .map((device) => (
                      <SelectItem key={device.deviceId} value={device.deviceId}>
                        {device.label}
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
              items={[
                { label: "Off", value: "none" },
                ...outputDevices
                  .filter(
                    (device) =>
                      device.deviceId && device.deviceId !== mainOutputId
                  )
                  .map((device) => ({
                    label: device.label,
                    value: device.deviceId,
                  })),
              ]}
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
                <SelectItem value="none">Off</SelectItem>
                {outputDevices
                  .filter(
                    (device) =>
                      device.deviceId && device.deviceId !== mainOutputId
                  )
                  .map((device) => (
                    <SelectItem key={device.deviceId} value={device.deviceId}>
                      {device.label}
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
              />
              <span className="text-muted-foreground text-2xs w-10 text-right font-mono tabular-nums">
                {cueDelayMs} ms
              </span>
            </div>
          </AudioSettingRow>
        )}
      </div>

      <Collapsible>
        <CollapsibleTrigger className="group text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 flex items-center gap-1.5 rounded text-xs outline-none focus-visible:ring-3">
          <ChevronDownIcon className="size-3.5 transition-transform group-data-panel-open:rotate-180" />
          Troubleshooting
        </CollapsibleTrigger>
        <CollapsibleContent className="pt-3">
          <Button
            disabled={isCapturingDiagnostic}
            onClick={handleDiagnostic}
            size="sm"
            variant="outline"
          >
            <CopyIcon className="size-3.5" />
            {diagnosticLabel}
          </Button>
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}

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
      className="py-3 sm:grid sm:grid-cols-[minmax(0,1fr)_minmax(18rem,28rem)] sm:items-center"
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
