import { AppError } from "@avoid.quest/error";

import { whyNotSaved } from "@/lib/browser-storage";
import { loadOnce } from "@/lib/load-once";

import { initializeRadios, radiosCollection } from "./radios";
import { initializeSettings, settingsCollection } from "./settings";

export async function initializeCriticalCollections(
  onSettingsReady?: () => void
) {
  const radios = radiosCollection.preload().then(() => initializeRadios());
  radiosInitialization = radios;
  const [syncChanges] = await Promise.all([
    radios,
    settingsCollection.preload().then(async () => {
      await initializeSettings();
      onSettingsReady?.();
    }),
  ]);
  return syncChanges;
}

let radiosInitialization: Promise<unknown> | undefined;

export const preparePlaybackSessions = loadOnce(async (): Promise<void> => {
  const { initializePlaybackSessions } = await import("./playback-sessions");
  try {
    await radiosInitialization;
    await initializePlaybackSessions();
  } catch (cause) {
    throw new AppError({
      category: "unknown",
      cause,
      code: "SAVED_SESSIONS",
      safeMessage: whyNotSaved(
        cause,
        "What was saved in this browser couldn't be read"
      ),
    });
  }
});
