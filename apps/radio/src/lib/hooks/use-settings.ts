import { useLiveQuery } from "@tanstack/react-db";
import type { Collection, NonSingleResult } from "@tanstack/react-db";

import { settingsCollection } from "@/lib/collections/settings";
import type { SettingsRecord } from "@/lib/collections/settings";
import { normalizePlayerMode } from "@/lib/normalize-player-mode";

import { createCollectionSelector } from "./collection-selector";

const SETTINGS_ID = "app-settings";

/**
 * Get current settings.
 * NOTE: This hook uses useLiveQuery which doesn't support SSR.
 * Components using this hook must be wrapped in <ClientOnly>.
 */
export function useSettings() {
  const result = useLiveQuery(
    settingsCollection as Collection<SettingsRecord, string> & NonSingleResult
  );

  return {
    data: result.data.find((settings) => settings.id === SETTINGS_ID) as
      | SettingsRecord
      | undefined,
    isReady: result.isReady,
    status: result.status,
  };
}

const useSettingsRows = createCollectionSelector(settingsCollection);

const useSettingsProjection = <T>(
  select: (record: SettingsRecord | undefined) => T
): T => useSettingsRows((rows) => select(rows.get(SETTINGS_ID)));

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
const DEFAULT_AUDIO = {
  cueOutputId: null as string | null,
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
