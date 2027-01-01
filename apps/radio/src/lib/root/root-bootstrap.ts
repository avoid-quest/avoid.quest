import { preloadRadioMode } from "@/components/radio/radio-mode-loader";
import { initializeCriticalCollections } from "@/lib/collections/initialize";
import { applySyncChanges } from "@/lib/collections/radios";
import type { SyncChanges } from "@/lib/collections/radios";
import { getSettings } from "@/lib/collections/settings";
import { delay } from "@/lib/delay";
import { followSavedMode } from "@/lib/mode-lifecycle-boot";
import { normalizePlayerMode } from "@/lib/normalize-player-mode";

export { createRootQueryClient } from "./root-query-client";

export async function initializeRootCollections(
  isHome = true,
  loadScreen: (mode: unknown) => Promise<unknown> = preloadRadioMode,
  start = followSavedMode
): Promise<SyncChanges | null> {
  let screen: Promise<boolean> | undefined;
  const syncChanges = await initializeCriticalCollections(() => {
    screen = loadScreen(getSettings()?.player.mode ?? "single").then(
      () => true,
      () => false
    );
  });
  if (isHome) {
    const mode = normalizePlayerMode(getSettings()?.player.mode);
    if ((await screen) && mode !== "single") {
      await start(mode);
    }
    await delay(0);
  }
  return syncChanges;
}

export async function loadRootSyncChanges(
  initialize = initializeRootCollections
): Promise<SyncChanges | null> {
  return (await initialize()) ?? null;
}

export async function applyRootSyncChanges(
  changes: SyncChanges,
  applyChanges: (
    changes: SyncChanges
  ) => void | Promise<void> = applySyncChanges
): Promise<void> {
  await applyChanges(changes);
}
