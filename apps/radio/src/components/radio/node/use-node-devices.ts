import { useAudioDevices } from "@/lib/audio";
import type { AudioDeviceInfo } from "@/lib/audio";

export type NodeDevice = { deviceId: string; label: string };

function isPlaceholder(label: string, prefix: string): boolean {
  return !label || label.startsWith(`${prefix} `);
}

export function nodeDevices(
  devices: readonly AudioDeviceInfo[],
  prefix: "Input" | "Output"
): NodeDevice[] {
  return devices
    .filter((device) => device.deviceId)
    .map((device, index) => ({
      deviceId: device.deviceId,
      label: isPlaceholder(device.label, prefix)
        ? `${prefix} ${index + 1}`
        : device.label,
    }));
}

export function useNodeDevices({ enabled = true }: { enabled?: boolean } = {}) {
  const {
    inputDevices,
    outputDevices,
    permissionState,
    isLoading,
    requestPermission,
    refreshDevices,
  } = useAudioDevices({ enabled, queryPermission: true });
  const inputs = nodeDevices(inputDevices, "Input");
  const outputs = nodeDevices(outputDevices, "Output");
  const granted = permissionState === "granted";
  return {
    inputs,
    inputsListed: granted && (inputs.length > 0 || outputs.length > 0),
    isLoading,
    outputs,
    outputsListed: granted && outputs.length > 0,
    permissionState,
    refreshDevices,
    requestPermission,
  };
}

export type NodeDevices = ReturnType<typeof useNodeDevices>;

export function isUnplugged(
  deviceId: string | null,
  devices: readonly NodeDevice[],
  listed: boolean
): boolean {
  return (
    deviceId !== null &&
    listed &&
    !devices.some((device) => device.deviceId === deviceId)
  );
}
