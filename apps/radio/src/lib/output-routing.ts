import {
  getAudioSettings,
  getDelaySettings,
  getSettings,
  settingsCollection,
} from "./collections/settings.js";

export type OutputRoutingSettings = {
  cueDelayMs: number;
  cueOutputId: string | null;
  mainDelayMs: number;
  mainOutputId: string;
};

function normalizeSettings(
  settings: OutputRoutingSettings
): OutputRoutingSettings {
  return {
    ...settings,
    cueDelayMs: Math.max(0, Math.min(500, settings.cueDelayMs)),
    cueOutputId:
      settings.cueOutputId === settings.mainOutputId
        ? null
        : settings.cueOutputId,
    mainDelayMs: Math.max(0, Math.min(500, settings.mainDelayMs)),
  };
}

const collectionOutputSettings = {
  read: (): OutputRoutingSettings => {
    const audio = getAudioSettings();
    const delay = getDelaySettings();
    return {
      cueDelayMs: delay.cueDelayMs,
      cueOutputId: audio.cueOutputId,
      mainDelayMs: delay.mainDelayMs,
      mainOutputId: audio.mainOutputId,
    };
  },
  write: (settings: OutputRoutingSettings): void => {
    const current = getSettings();
    if (!current) {
      return;
    }
    settingsCollection.update(current.id, (draft) => {
      draft.audio = {
        ...current.audio,
        cueOutputId: settings.cueOutputId,
        delay: {
          cueDelayMs: settings.cueDelayMs,
          mainDelayMs: settings.mainDelayMs,
        },
        mainOutputId: settings.mainOutputId,
      };
    });
  },
};

/** Saves how the speakers are set, which the player follows. */
export function saveOutputSettings(
  patch: Partial<OutputRoutingSettings>
): void {
  collectionOutputSettings.write(
    normalizeSettings({ ...collectionOutputSettings.read(), ...patch })
  );
}
