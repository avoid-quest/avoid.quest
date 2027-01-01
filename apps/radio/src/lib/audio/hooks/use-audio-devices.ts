/**
 * useAudioDevices hook
 *
 * Shared logic for enumerating audio devices, requesting permissions,
 * and listening for device hot-plug events.
 */

import { captureError } from "@avoid.quest/error";
import { useCallback, useEffect, useState } from "react";

import { reportFirstFailureOf } from "@/lib/report-failure";

import {
  getAudioDevices,
  requestDevicePermission,
} from "../playback/audio-devices.js";
import type { AudioDeviceInfo } from "../playback/audio-devices.js";

type PermissionState = "prompt" | "granted" | "denied" | "error";

type UseAudioDevicesOptions = {
  /** Only load devices when this is true (e.g., when a dialog is open) */
  enabled?: boolean;
  /**
   * Also ask the Permissions API where the mic stands, so a blocked mic
   * reads as denied before anything is requested, and follow its changes.
   */
  queryPermission?: boolean;
};

type UseAudioDevicesReturn = {
  inputDevices: AudioDeviceInfo[];
  outputDevices: AudioDeviceInfo[];
  permissionState: PermissionState;
  isLoading: boolean;
  requestPermission: () => Promise<void>;
  refreshDevices: () => Promise<void>;
};

/** The browser's devices, or null when it fails to list them. */
async function listDevices(): Promise<AudioDeviceInfo[] | null> {
  try {
    return await getAudioDevices();
  } catch (error) {
    reportFirstFailureOf("listAudioDevices")(error);
    return null;
  }
}

export function useAudioDevices(
  options: UseAudioDevicesOptions = {}
): UseAudioDevicesReturn {
  const { enabled = true, queryPermission = false } = options;

  const [inputDevices, setInputDevices] = useState<AudioDeviceInfo[]>([]);
  const [outputDevices, setOutputDevices] = useState<AudioDeviceInfo[]>([]);
  const [permissionState, setPermissionState] =
    useState<PermissionState>("prompt");
  const [isLoading, setIsLoading] = useState(false);

  const loadDevices = useCallback(
    () =>
      listDevices().then((devices) => {
        if (!devices) {
          return;
        }
        setInputDevices(devices.filter(({ kind }) => kind === "audioinput"));
        setOutputDevices(devices.filter(({ kind }) => kind === "audiooutput"));

        const hasRealLabels = devices.some(
          (d) =>
            d.label &&
            !d.label.startsWith("Input ") &&
            !d.label.startsWith("Output ")
        );
        if (hasRealLabels) {
          setPermissionState("granted");
        }
      }),
    []
  );

  const requestPermission = useCallback(async () => {
    setIsLoading(true);
    try {
      const state = await requestDevicePermission();
      setPermissionState(state);
      if (state === "granted") {
        await loadDevices();
      }
    } catch (error) {
      captureError(error, { operation: "askForMicrophone", surface: "ui" });
      setPermissionState("error");
    }
    setIsLoading(false);
  }, [loadDevices]);

  const refreshDevices = useCallback(async () => {
    setIsLoading(true);
    await loadDevices();
    setIsLoading(false);
  }, [loadDevices]);

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the browser's devices, which are asked for once somebody wants them
  useEffect(() => {
    if (enabled) {
      void loadDevices();
    }
  }, [enabled, loadDevices]);

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the browser's permission for the mic, and when the user changes it
  useEffect(() => {
    if (!(enabled && queryPermission)) {
      return;
    }
    if (typeof navigator === "undefined" || !navigator.permissions?.query) {
      return;
    }
    let status: PermissionStatus | null = null;
    let cancelled = false;
    const apply = () => {
      if (!status || cancelled) {
        return;
      }
      const { state } = status;
      setPermissionState(state);
      if (state === "granted") {
        void loadDevices();
      }
    };
    navigator.permissions
      .query({ name: "microphone" })
      .then((result) => {
        if (cancelled) {
          return;
        }
        status = result;
        result.addEventListener("change", apply);
        apply();
      })
      .catch(() => {
        // Some browsers can't query the microphone permission.
      });
    return () => {
      cancelled = true;
      status?.removeEventListener("change", apply);
    };
  }, [enabled, queryPermission, loadDevices]);

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- the browser's devices, as they are plugged in and out
  useEffect(() => {
    if (!enabled) {
      return;
    }
    if (typeof navigator === "undefined" || !navigator.mediaDevices) {
      return;
    }
    const handler = () => void loadDevices();
    navigator.mediaDevices.addEventListener("devicechange", handler);
    return () => {
      navigator.mediaDevices.removeEventListener("devicechange", handler);
    };
  }, [enabled, loadDevices]);

  return {
    inputDevices,
    isLoading,
    outputDevices,
    permissionState,
    refreshDevices,
    requestPermission,
  };
}
