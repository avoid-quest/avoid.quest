import { preloadRadioMode } from "@/components/radio/radio-mode-loader";
import { initializeCriticalCollections } from "@/lib/collections/initialize";
import { applySyncChanges } from "@/lib/collections/radios";
import type { SyncChanges } from "@/lib/collections/radios";
import { getSettings } from "@/lib/collections/settings";
import { delay } from "@/lib/delay";
import { startMode } from "@/lib/mode-lifecycle-boot";
import { normalizePlayerMode } from "@/lib/normalize-player-mode";

export { createRootQueryClient } from "./root-query-client";

/** At home it also waits for the mode's screen, under the page's first one: see `loadedModes`. */
export async function initializeRootCollections(
  isHome = true,
  loadScreen: (mode: unknown) => Promise<unknown> = preloadRadioMode,
  start = startMode
): Promise<SyncChanges | null> {
  let screen: Promise<boolean> | undefined;
  const syncChanges = await initializeCriticalCollections(() => {
    screen = loadScreen(getSettings()?.player.mode ?? "single").then(
      () => true,
      // The page asks for it again as it shows it, and tells if that fails.
      () => false
    );
  });
  if (isHome) {
    const mode = normalizePlayerMode(getSettings()?.player.mode);
    if ((await screen) && mode !== "single") {
      // Its saved effects take a while to load, so they begin before React draws. Its session is
      // there with the screen; without one it would never start.
      await start(mode);
    }
    // The first screen gets its turn, for a finger or a key, before React draws all of the next one.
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
