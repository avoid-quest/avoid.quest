import { preloadRadioMode } from "@/components/radio/radio-mode-loader";
import { initializeCriticalCollections } from "@/lib/collections/initialize";
import { applySyncChanges } from "@/lib/collections/radios";
import type { SyncChanges } from "@/lib/collections/radios";
import { getSettings } from "@/lib/collections/settings";

export { createRootQueryClient } from "./root-query-client";

/** At home it also waits for the mode's screen, under the page's first one: see `loadedModes`. */
export async function initializeRootCollections(
  isHome = true,
  loadScreen: (mode: unknown) => Promise<unknown> = preloadRadioMode
): Promise<SyncChanges | null> {
  let screen: Promise<unknown> | undefined;
  const syncChanges = await initializeCriticalCollections(() => {
    screen = loadScreen(getSettings()?.player.mode ?? "single").catch(
      (error) => {
        console.error("[radio] Failed to preload radio mode:", error);
      }
    );
  });
  if (isHome) {
    await screen;
    // The first screen gets its turn, for a finger or a key, before React draws all of the next one.
    await new Promise((resolve) => setTimeout(resolve, 0));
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

export function reportRootBootstrapError(
  error: unknown,
  log: (message: string, error: unknown) => void = console.error
): void {
  log("[radio] Failed to initialize collections:", error);
}
