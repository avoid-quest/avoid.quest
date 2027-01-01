import { requestMicrophoneAccess } from "@avoid.quest/media/routing";
import { Effect, Result } from "effect";

export type AudioDeviceInfo = {
  deviceId: string;
  label: string;
  kind: "audioinput" | "audiooutput";
  groupId: string;
};

type DevicePermissionState = "prompt" | "granted" | "denied" | "error";

export async function getAudioDevices(): Promise<AudioDeviceInfo[]> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices) {
    return [];
  }

  const devices = await navigator.mediaDevices.enumerateDevices();

  return devices
    .filter(
      (d): d is MediaDeviceInfo & { kind: "audioinput" | "audiooutput" } =>
        d.kind === "audioinput" || d.kind === "audiooutput"
    )
    .map((d) => ({
      deviceId: d.deviceId,
      groupId: d.groupId,
      kind: d.kind,
      label:
        d.label ||
        `${d.kind === "audioinput" ? "Input" : "Output"} ${d.deviceId.slice(0, 8)}`,
    }));
}

export async function requestDevicePermission(): Promise<DevicePermissionState> {
  const answer = await Effect.runPromise(
    Effect.result(requestMicrophoneAccess())
  );
  if (Result.isSuccess(answer)) {
    return "granted";
  }
  return answer.failure.code === "PERMISSION_DENIED" ? "denied" : "error";
}
