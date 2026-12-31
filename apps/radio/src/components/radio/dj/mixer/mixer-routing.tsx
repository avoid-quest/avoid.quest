import { HeadphonesIcon, Volume2Icon } from "lucide-react";
import { useEffect } from "react";

import { SettingsButton } from "@/components/settings/settings-button";
import { useAudioDevices } from "@/lib/audio";
import type { AudioDeviceInfo } from "@/lib/audio";
import { isSinkIdSupported } from "@/lib/audio/utils";
import { useAudioSettings, useDelaySettings } from "@/lib/hooks/use-settings";

function resolveDeviceLabel(
  deviceId: string | null,
  outputDevices: AudioDeviceInfo[]
): string {
  if (!deviceId || deviceId === "default") {
    return "System default";
  }
  const device = outputDevices.find((d) => d.deviceId === deviceId);
  return device?.label || "On";
}

/** Where the audio goes, in one line. Click to change it in audio settings. */
export function MixerRouting() {
  const audioSettings = useAudioSettings();
  const delaySettings = useDelaySettings();
  const { outputDevices, refreshDevices } = useAudioDevices();

  const { cueOutputId, mainOutputId: configuredMainOutputId } = audioSettings;

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the browser's devices: outputs are picked in settings once there is a permission, and the list may be from before it
  useEffect(() => {
    void refreshDevices();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- another choice in settings is the only sign that there are names now
  }, [cueOutputId, configuredMainOutputId, refreshDevices]);
  const canResolveDevices = isSinkIdSupported();
  const mainLabel = canResolveDevices
    ? resolveDeviceLabel(configuredMainOutputId ?? "default", outputDevices)
    : "System default";
  let cueLabel = "Cue off";
  if (cueOutputId) {
    cueLabel = canResolveDevices
      ? resolveDeviceLabel(cueOutputId, outputDevices)
      : "System default";
  }
  const delays = [
    `Main delay ${delaySettings.mainDelayMs} ms`,
    cueOutputId ? `cue delay ${delaySettings.cueDelayMs} ms` : null,
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <SettingsButton
      defaultTab="audio"
      trigger={
        <button
          className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 flex w-full items-center gap-3 rounded-sm text-xs outline-none focus-visible:ring-3"
          title={`${delays}. Click to change outputs.`}
          type="button"
        >
          <span className="flex min-w-0 flex-1 items-center gap-1">
            <Volume2Icon className="size-3.5 shrink-0" />
            <span className="truncate">{mainLabel}</span>
          </span>
          <span className="flex min-w-0 items-center gap-1">
            <HeadphonesIcon className="size-3.5 shrink-0" />
            <span className="truncate">{cueLabel}</span>
          </span>
        </button>
      }
    />
  );
}
