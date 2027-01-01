import { clearDjOutputError } from "@/lib/dj/dj-error-surface";
import { saveOutputSettings } from "@/lib/output-routing.js";
import type { OutputRoutingSettings } from "@/lib/output-routing.js";
import { modes } from "@/lib/player/current";

async function applySettings(
  patch: Partial<OutputRoutingSettings>
): Promise<void> {
  clearDjOutputError();
  if (modes.setSpeakers) {
    await modes.setSpeakers(patch);
  } else {
    saveOutputSettings(patch);
  }
}

export async function applyMainOutputDevice(deviceId: string): Promise<void> {
  await applySettings({ mainOutputId: deviceId });
}

export async function applyCueOutputDevice(
  deviceId: string | null
): Promise<void> {
  await applySettings({ cueOutputId: deviceId });
}

export function setHeadphoneVolume(volume: number): void {
  modes.player?.set("cue:volume", Math.max(0, Math.min(1, volume)));
}

export async function setMainOutputDelay(ms: number): Promise<void> {
  await applySettings({ mainDelayMs: ms });
}

export async function setCueOutputDelay(ms: number): Promise<void> {
  await applySettings({ cueDelayMs: ms });
}

export async function autoCompensateLatency(): Promise<number | null> {
  const latencyMs = Math.round((modes.player?.latency() ?? 0) * 1000);
  if (latencyMs === 0) {
    return null;
  }
  await setMainOutputDelay(latencyMs);
  return latencyMs;
}

export function setCrossfadePosition(position: number): void {
  modes.player?.set("crossfader", position);
}

export function setMasterVolume(volume: number): void {
  modes.player?.set("main:volume", volume);
  modes.player?.set("direct:volume", volume);
}

export function setDjTempo(tempo: number): void {
  modes.player?.set("tempo", tempo);
}
