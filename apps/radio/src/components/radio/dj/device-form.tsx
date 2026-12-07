// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler stabilizes component handlers

import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Spinner,
} from "@avoid.quest/ui";
import { MicIcon, RefreshCwIcon, ShieldAlertIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { useAudioDevices } from "@/lib/audio";

type DeviceFormProps = {
  onLoad: (deviceId: string, deviceLabel: string) => void;
  onCancel?: () => void;
};

export function DeviceForm({ onLoad, onCancel }: DeviceFormProps) {
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);

  const {
    inputDevices,
    permissionState,
    isLoading,
    requestPermission,
    refreshDevices,
  } = useAudioDevices();

  // Filter out devices with empty deviceId (browser placeholder entries)
  const validDevices = inputDevices.filter((d) => d.deviceId);

  // Auto-select first device when devices become available
  useEffect(() => {
    if (validDevices.length > 0) {
      setSelectedDeviceId((prev) => prev ?? validDevices[0]?.deviceId ?? null);
    }
  }, [validDevices]);

  const handleLoad = () => {
    if (selectedDeviceId) {
      const device = validDevices.find((d) => d.deviceId === selectedDeviceId);
      onLoad(selectedDeviceId, device?.label ?? "Audio input");
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto py-2">
      {permissionState === "denied" && (
        <Alert variant="destructive">
          <ShieldAlertIcon />
          <AlertTitle>Microphone access denied</AlertTitle>
          <AlertDescription>
            Allow microphone access in your browser settings, then reload.
          </AlertDescription>
        </Alert>
      )}
      {permissionState !== "granted" && permissionState !== "denied" && (
        <Alert>
          <MicIcon />
          <AlertDescription>
            <p>Grant microphone access to see your input devices by name.</p>
            <Button
              className="h-7 text-xs"
              disabled={isLoading}
              onClick={requestPermission}
              size="sm"
              variant="outline"
            >
              {isLoading ? <Spinner /> : <MicIcon />}
              {isLoading ? "Requesting…" : "Grant access"}
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {validDevices.length > 0 && (
        <div className="flex items-center gap-2">
          <Select
            disabled={isLoading}
            items={validDevices.map((device) => ({
              label: device.label,
              value: device.deviceId,
            }))}
            onValueChange={(next) => setSelectedDeviceId(next)}
            value={selectedDeviceId}
          >
            <SelectTrigger
              aria-label="Audio input"
              className="h-6 min-w-0 flex-1 px-2 text-xs data-[size=sm]:h-6"
              size="sm"
            >
              <SelectValue placeholder="Choose an input" />
            </SelectTrigger>
            <SelectContent>
              {validDevices.map((device) => (
                <SelectItem key={device.deviceId} value={device.deviceId}>
                  {device.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            aria-label="Refresh devices"
            className="size-7"
            disabled={isLoading}
            onClick={refreshDevices}
            size="icon"
            variant="ghost"
          >
            <RefreshCwIcon className={isLoading ? "animate-spin" : undefined} />
          </Button>
        </div>
      )}

      <div className="mt-auto flex justify-end gap-2 border-border/50 border-t pt-2">
        {onCancel ? (
          <Button
            className="h-7 text-xs"
            disabled={isLoading}
            onClick={onCancel}
            size="sm"
            variant="ghost"
          >
            Cancel
          </Button>
        ) : null}
        {validDevices.length > 0 && (
          <Button
            className="h-7 text-xs"
            disabled={isLoading || !selectedDeviceId}
            onClick={handleLoad}
            size="sm"
          >
            Load input
          </Button>
        )}
      </div>
    </div>
  );
}
