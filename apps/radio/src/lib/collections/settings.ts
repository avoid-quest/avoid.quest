import {
  createCollection,
  localStorageCollectionOptions,
} from "@tanstack/react-db";
import { z } from "zod";

import { isWebKitBrowser } from "@/lib/audio/playback/browser-support";
import { getChangelogSeenAt, markChangelogSeen } from "@/lib/changelog";
import { reportFirstFailureOf } from "@/lib/report-failure";

import { CHANGELOG_STORAGE_KEY, settings as defaultSettings } from "../const";
import { normalizePlayerMode } from "../normalize-player-mode";
import { createMemoryFallbackStorage } from "./memory-fallback-storage";
import { repairRow } from "./repair-row";
import { untilThere } from "./until-there";

const playerModeSchema = z.enum(["node", "single", "dj"]);

const playerSettingsSchema = z.object({
  mode: playerModeSchema.default("single"),
  restoreStateOnLoad: z.boolean().default(true),
});

const delaySettingsSchema = z.object({
  cueDelayMs: z.number().min(0).max(500).default(0),
  mainDelayMs: z.number().min(0).max(500).default(0),
});

const inputDeckSettingsSchema = z.object({
  channelFilter: z.number().min(-1).max(1),
  collapsed: z.boolean(),
  deviceId: z.string().nullable(),
  effectsDryWet: z.number().min(0).max(1),
  goLiveOnStart: z.boolean(),
  pan: z.number().min(-1).max(1),
  volume: z.number().min(0).max(1.585),
});

const audioSettingsSchema = z.object({
  cueOutputId: z.string().nullable().default(null),
  delay: delaySettingsSchema.optional(),
  inputDeck: inputDeckSettingsSchema.optional(),
  mainOutputId: z.string().default("default"),
});

const settingsSchema = z.object({
  audio: audioSettingsSchema.optional(),
  id: z.string(),
  player: playerSettingsSchema,
});

export type SettingsRecord = z.infer<typeof settingsSchema>;

const SETTINGS_ID = "app-settings";

export const SETTINGS_STORAGE_KEY = "radio-app-settings";

const startupSettings = (): SettingsRecord => ({
  id: SETTINGS_ID,
  player: {
    mode: defaultSettings.player.mode,
    restoreStateOnLoad: defaultSettings.player.restoreStateOnLoad ?? true,
  },
});

const storedSettingsSchema = settingsSchema.extend({
  player: playerSettingsSchema.extend({ mode: z.string() }),
});

let replacedPlayerMode: string | undefined;

const getSettingsKey = (settings: SettingsRecord) => settings.id;
const settingsStorage = createMemoryFallbackStorage(getSettingsKey, {
  repair: (row, key) =>
    key === SETTINGS_ID
      ? repairRow(storedSettingsSchema, row, startupSettings())
      : undefined,
});

const settingsCollectionOptions = localStorageCollectionOptions({
  gcTime: 0,
  getKey: getSettingsKey,
  id: "settings",
  schema: settingsSchema,
  startSync: true,
  storage: settingsStorage.rows,
  storageEventApi: settingsStorage.storageEventApi,
  storageKey: SETTINGS_STORAGE_KEY,
});
settingsCollectionOptions.sync.getSyncMetadata = () => ({
  storageKey: SETTINGS_STORAGE_KEY,
  storageType: "custom",
});

export const settingsCollection = createCollection(settingsCollectionOptions);

function getNewestChangelogDate(): string | undefined {
  return typeof __CHANGELOG_NEWEST_DATE__ === "string"
    ? __CHANGELOG_NEWEST_DATE__
    : undefined;
}

function insertStartupSettings(rows: SettingsRecord[]): Promise<void> {
  return settingsStorage.persistOrKeepInMemory(
    () => settingsCollection.insert(rows).when("settled"),
    "settings"
  );
}

export function getSettings(): SettingsRecord | undefined {
  return settingsCollection.state.get(SETTINGS_ID);
}

export function migrateLegacyPlayerMode(): void {
  const mode: unknown = getSettings()?.player.mode;
  if (mode === undefined) {
    return;
  }
  const next = normalizePlayerMode(mode);
  if (next === mode) {
    return;
  }
  try {
    settingsCollection.update(SETTINGS_ID, (draft) => {
      draft.player.mode = next;
    });
    replacedPlayerMode ??=
      typeof mode === "string" ? mode : JSON.stringify(mode);
  } catch (error) {
    reportFirstFailureOf("migratePlayerMode")(error);
  }
}

export async function initializeSettings(): Promise<void> {
  const existing = await settingsCollection.stateWhenReady();

  if (!existing.has(SETTINGS_ID)) {
    if (getChangelogSeenAt(CHANGELOG_STORAGE_KEY) === null) {
      markChangelogSeen(CHANGELOG_STORAGE_KEY, getNewestChangelogDate());
    }
    await insertStartupSettings([startupSettings()]);
  }

  migrateLegacyPlayerMode();
}

export function getReplacedPlayerMode(): string | undefined {
  return replacedPlayerMode;
}

export const waitForSettings = (): Promise<void> =>
  untilThere(settingsCollection, () => getSettings() !== undefined);

export function setPlayerMode(mode: z.infer<typeof playerModeSchema>): void {
  const existing = getSettings();
  if (existing) {
    settingsCollection.update(SETTINGS_ID, (draft) => {
      draft.player.mode = mode;
    });
  } else {
    settingsCollection.insert({
      id: SETTINGS_ID,
      player: {
        mode,
        restoreStateOnLoad: true,
      },
    });
  }
}

export function setRestoreStateOnLoad(restore: boolean): void {
  const existing = getSettings();
  if (existing) {
    settingsCollection.update(SETTINGS_ID, (draft) => {
      draft.player.restoreStateOnLoad = restore;
    });
  }
}

export function updatePlayerSettings(
  updater: (player: SettingsRecord["player"]) => Partial<{
    mode: "single" | "node" | "dj";
    restoreStateOnLoad: boolean;
  }>
): void {
  const existing = getSettings();
  if (existing) {
    settingsCollection.update(SETTINGS_ID, (draft) => {
      const updates = updater(existing.player);
      if (updates.mode !== undefined) {
        draft.player.mode = updates.mode;
      }
      if (updates.restoreStateOnLoad !== undefined) {
        draft.player.restoreStateOnLoad = updates.restoreStateOnLoad;
      }
    });
  }
}

export function getAudioSettings(): NonNullable<SettingsRecord["audio"]> {
  const settings = getSettings();
  return (
    settings?.audio ?? {
      cueOutputId: null,
      delay: {
        cueDelayMs: 0,
        mainDelayMs: 0,
      },
      mainOutputId: "default",
    }
  );
}

export function getDelaySettings(): {
  mainDelayMs: number;
  cueDelayMs: number;
} {
  const audio = getAudioSettings();
  return audio.delay ?? { cueDelayMs: 0, mainDelayMs: 0 };
}

export function shouldUseNativeSinglePlayback(
  audio = getAudioSettings()
): boolean {
  const mainDelayMs = audio.delay?.mainDelayMs ?? 0;
  return (
    audio.mainOutputId === "default" && (mainDelayMs === 0 || isWebKitBrowser())
  );
}

export function setMainDelayMs(delayMs: number): void {
  const existing = getSettings();
  if (existing) {
    settingsCollection.update(SETTINGS_ID, (draft) => {
      if (draft.audio) {
        if (draft.audio.delay) {
          draft.audio.delay.mainDelayMs = delayMs;
        } else {
          draft.audio.delay = { cueDelayMs: 0, mainDelayMs: delayMs };
        }
      } else {
        draft.audio = {
          cueOutputId: null,
          delay: { cueDelayMs: 0, mainDelayMs: delayMs },
          mainOutputId: "default",
        };
      }
    });
  }
}
