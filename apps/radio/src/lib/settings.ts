import { getBrowserStorage } from "./browser-storage";
import {
  deletePlaybackSession,
  initializePlaybackSessions,
  initializeRadios,
  initializeSettings,
  radiosCollection,
  settingsCollection,
} from "./collections";
import { LEGACY_MULTIPLE_SESSION_ID } from "./collections/migrations/legacy-records";
import { removeCorruptData } from "./collections/stored-rows";

const SETTINGS_ID = "app-settings";

export const resetAllSettings = async (): Promise<void> => {
  const radios = [...radiosCollection.state.values()];
  for (const radio of radios) {
    radiosCollection.delete(radio.id);
  }

  const settings = settingsCollection.state.get(SETTINGS_ID);
  if (settings) {
    settingsCollection.delete(SETTINGS_ID);
  }

  const sessionIds = [
    "single",
    "node",
    "dj",
    LEGACY_MULTIPLE_SESSION_ID,
  ] as const;
  for (const sessionId of sessionIds) {
    deletePlaybackSession(sessionId);
  }

  const storage = getBrowserStorage("localStorage");
  storage?.removeItem("radio-app-dj-decks");
  storage?.removeItem("radio-app-dj-mixer");
  storage?.removeItem("radio-app-single-state");
  if (storage) {
    removeCorruptData(storage, "radio-app-playback-sessions");
    removeCorruptData(storage, "radio-app-radios");
    removeCorruptData(storage, "radio-app-settings");
  }

  await initializeSettings();
  await initializeRadios();
  await initializePlaybackSessions();
};
