import { settingsCollection } from "@/lib/collections/settings";
import type { SettingsRecord } from "@/lib/collections/settings";
import { normalizePlayerMode } from "@/lib/normalize-player-mode";

import { createCollectionSelector } from "./collection-selector";

const SETTINGS_ID = "app-settings";

const useSettingsRows = createCollectionSelector(settingsCollection);

const useSettingsProjection = <T>(
  select: (record: SettingsRecord | undefined) => T
): T => useSettingsRows((rows) => select(rows.get(SETTINGS_ID)));

/** All settings; the parts of the app that need only some have a hook for them below. */
export function useSettings() {
  return useSettingsProjection((record) => ({
    data: record,
    isReady: settingsCollection.status === "ready",
  }));
}

export function usePlayerModeState() {
  return useSettingsProjection((record) => ({
    hasSettings: Boolean(record),
    isReady: settingsCollection.status === "ready",
    mode: normalizePlayerMode(record?.player.mode),
  }));
}

export function usePlayerMode() {
  return useSettingsProjection((record) =>
    normalizePlayerMode(record?.player.mode)
  );
}

const DEFAULT_DELAY = { cueDelayMs: 0, mainDelayMs: 0 };
const DEFAULT_AUDIO: NonNullable<SettingsRecord["audio"]> = {
  cueOutputId: null,
  delay: DEFAULT_DELAY,
  mainOutputId: "default",
};

export function useAudioSettings() {
  return useSettingsProjection((record) => record?.audio ?? DEFAULT_AUDIO);
}

export function useDelaySettings(): {
  mainDelayMs: number;
  cueDelayMs: number;
} {
  return useSettingsProjection(
    (record) => record?.audio?.delay ?? DEFAULT_DELAY
  );
}

// Re-export mutation functions
export {
  setMainDelayMs,
  setPlayerMode,
  setRestoreStateOnLoad,
} from "@/lib/collections/settings";
